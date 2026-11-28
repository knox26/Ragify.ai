import type { UploadStatus } from "@prisma/client";
import prisma from "../db/dbConfig";
import { abortMultipartUpload } from "../services/r2Service";

// Abandoned uploads have no advance path: the request path moves
// PENDING_UPLOAD -> UPLOAD_COMPLETED, and the scheduler enqueues from there.
// If the client vanishes mid-upload (closed tab, cancelled fetch, crash),
// nothing ever advances the row — it orphans forever and keeps the /statuses
// poll alive. Mark anything that has sat untouched past the window as FAILED
// and release its dangling R2 multipart upload.
//
// The window is generous: presigned part URLs expire in ~5m, so an upload
// older than the window was abandoned by construction.
const STALE_UPLOAD_MS = 6 * 60 * 60 * 1000; // 6h
const BATCH_SIZE = 100;

const STALE_STATUSES: UploadStatus[] = ["PENDING_UPLOAD"];

/**
 * Mark stale PENDING_UPLOAD documents as FAILED and abort their dangling R2
 * multipart uploads. Returns how many were reconciled.
 *
 * Only PENDING_UPLOAD is reaped: UPLOAD_COMPLETED means "awaiting enqueue"
 * and is the scheduler's job no matter its age — failing it after an outage
 * would orphan a successfully uploaded R2 object with the wrong message.
 *
 * Staleness is measured by updatedAt, NOT createdAt. The window is generous:
 * presigned part URLs expire in ~5m, so an upload older than the window was
 * abandoned by construction.
 *
 * QUEUED / PROCESSING are worker-owned and have BullMQ stalled-recovery —
 * never touch them here.
 *
 * The transition is a conditional claim: updateMany only matches rows that
 * are STILL in STALE_STATUSES, so a row complete-upload advanced between
 * the select above and the claim here (PENDING_UPLOAD -> UPLOAD_COMPLETED)
 * is left alone. The R2 abort runs only after the claim lands, never before.
 */
export async function reconcileStaleUploads(): Promise<number> {
  const cutoff = new Date(Date.now() - STALE_UPLOAD_MS);

  const stale = await prisma.document.findMany({
    where: {
      status: { in: STALE_STATUSES },
      updatedAt: { lt: cutoff },
    },
    select: { id: true, uploadId: true, r2Key: true },
    orderBy: { updatedAt: "asc" },
    take: BATCH_SIZE,
  });

  let reconciled = 0;

  for (const doc of stale) {
    // Claim atomically: only rows STILL stale are ours. If complete-upload
    // advanced this row since the select, count is 0 and we walk away — no
    // clobbering an UPLOAD_COMPLETED row back to FAILED.
    const claim = await prisma.document.updateMany({
      where: { id: doc.id, status: { in: STALE_STATUSES } },
      data: {
        status: "FAILED",
        errorMessage: "Upload abandoned — never completed",
      },
    });

    if (claim.count === 0) {
      continue;
    }

    // Claimed, so the dangling R2 upload is ours to release. Best-effort —
    // it may already be gone, or the parts may have completed despite the DB
    // never recording it.
    if (doc.uploadId) {
      try {
        await abortMultipartUpload({ r2Key: doc.r2Key, uploadId: doc.uploadId });
      } catch (error) {
        console.error("[reconcile] failed to abort multipart:", error);
      }
    }

    reconciled++;
  }

  return reconciled;
}
