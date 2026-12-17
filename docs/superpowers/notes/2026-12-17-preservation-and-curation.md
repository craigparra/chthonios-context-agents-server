# Phase 3.3e — Preservation and curation

Working notes · 17 December 2026 · [Roadmap](../../architecture.md#memory-and-continuity) · [Ledger rehearsal](../../class-memory.md) · [Selective retention](2026-12-16-memory-model.md#selective-retention)

An Orders analyst relied on Ledger mapping revision 7. Revision 8 is now current. Months after the analyst retires, the Secretariat needs to establish what the analyst saw. Can an authorised reviewer recover revision 7 and verify it against the original citation?

## Starting point

The [memory reader](../../../src/memory/read.ts#L75) can verify the exact source or a permitted retained copy or extract. The [recovery test](../../../test/memory-read.test.ts#L300) supplies the copy and provenance. We still need to establish who arranges preservation and how the custodian knows the evidence will remain available.

Keep the original identity, revision, provenance and citation. Share a retained revision within an authorised access boundary. A reader needs current permission. Report a gap to an authorised reviewer if revision 7 cannot be recovered. Revision 8 answers a different question.

[Routine searches exclude archives](2026-12-16-memory-model.md#agreed-archive-access). An authorised reader can follow a citation directly. The Librarian can undertake a wider commissioned investigation. The Curator can restore material to operational use under its mandate. The archive namespace prefix remains a proposal.

## Open question — when is preservation assured?

Chthonios [revision history](../../../../chthonios/docs/iac/how-to.md#keep-revision-history) supports [duration or count limits](../../../../chthonios/docs/iac/resource-reference.md#resourcelogpolicy). An example policy could require evidence for seven years while its source keeps only the latest hundred revisions. Revision 7 could disappear before the first scheduled archival review. What assurance must the custodian obtain before a consequential decision relies on it?
