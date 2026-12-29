"use client";

import { useEffect, useState } from "react";
import { fetchSourceEvidence, messageOf, type ChunkEvidence, type DocumentMetadata } from "@/lib/api";
import { label, page } from "@/lib/format";
import { Alert, CopyButton, Dialog } from "./ui";

/** What the reader clicked, so the panel can name the figure and not only its record. */
export interface About { title: string; value: string }
export interface SourceRequest { id: string; known?: ChunkEvidence; about?: About }

export function SourcePanel({ request, docs, onClose }: { request: SourceRequest; docs: DocumentMetadata[]; onClose: () => void }) {
  const [state, setState] = useState<{ source?: ChunkEvidence; error?: string }>({ source: request.known });
  useEffect(() => {
    let live = true;
    fetchSourceEvidence(request.id).then(
      (source) => live && setState({ source }),
      (e: unknown) => live && setState((s) => ({ ...s, error: messageOf(e) })),
    );
    return () => { live = false; };
  }, [request.id]);
  const s = state.source;
  const file = docs.find((d) => d.document_id === s?.document_id)?.filename;
  return (
    <Dialog side title={request.about?.title ?? (s ? `${s.company}, ${s.fiscal_year}` : "Source")} onClose={onClose}>
      {request.about && <p className="filed-value">{request.about.value}</p>}
      {!s && !state.error && <p role="status">Loading the record…</p>}
      {state.error && <Alert>{s ? `The stored record could not be reloaded, so this is the copy that came with the answer. ${state.error}` : state.error}</Alert>}
      {s && (
        <>
          <blockquote className="record">{s.text}</blockquote>
          <dl>
            {file && <><dt>File</dt><dd>{file}</dd></>}
            <dt>Section</dt><dd>{s.section || "Not recorded"}</dd>
            <dt>Location</dt><dd>{page(s)}</dd>
            <dt>Basis</dt><dd>{label(s.reporting_basis)}</dd>
            <dt>Amounts in</dt><dd>{s.currency} {s.scale_unit}</dd>
            <dt>Record</dt><dd className="mono">{s.evidence_id}</dd>
          </dl>
          <div className="actions"><CopyButton text={() => `${s.text}\n${s.company} ${s.fiscal_year}, ${s.section}, ${page(s)} [${s.evidence_id}]`}>Copy record</CopyButton></div>
        </>
      )}
    </Dialog>
  );
}
