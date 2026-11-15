# Evidence gaps and review summary

Source export: `export_b51a2b4_20261114_234429` (code `b51a2b4`). Evidence: `s2_evidence 0.2.0`. Image-quality reviewer: Naman.

Every location keeps all 10 radar dates. A gap means no 2026 Sentinel-2 pass within -6..+6 days of that radar date passed screening and review. Gaps are shown as gaps and never filled.
2026-06-23 is a gap at all 6 locations (cloud). That date is shown in the app but not used by the model.

| Location | Fixture | State | Pre-season chips | In-season chips | Gaps (radar dates) | Rejected in review |
|---|---|---|---|---|---|---|
| `sanjiang-px-004582-004548` | agree_rice | consistent | 0 | 7/10 | 2026-06-23, 2026-07-05, 2026-10-21 | none |
| `sanjiang-px-003230-001290` | agree_dryland | consistent | 2 | 8/10 | 2026-06-23, 2026-07-17 | 2026-06-22, 2026-08-11, 2026-09-08 |
| `sanjiang-px-003981-001530` | review_map_rice_model_dryland | review | 2 | 7/10 | 2026-06-23, 2026-07-05, 2026-07-17 | 2026-08-11 |
| `sanjiang-px-002392-004553` | review_map_dryland_model_rice | review | 0 | 8/10 | 2026-06-23, 2026-07-05 | none |
| `sanjiang-px-002966-004196` | low_margin | insufficient_evidence | 0 | 8/10 | 2026-06-23, 2026-10-21 | 2026-07-17 |
| `sanjiang-px-002059-004786` | mixed_block | review | 0 | 8/10 | 2026-06-23, 2026-07-05 | 2026-07-02 |

Totals: 4 pre-season and 46 in-season chips; 14 gaps over 60 location-dates.

## How the app must present these (EXPORT.md item 5, STATUS.md agreed wording)
- Chips are context for a human viewer, never validation and never 2026 truth. `quality_review` is an image-quality check (cloud, haze, shadow) only, not a crop label. `interpretation_status` is `not_reviewed`.
- `kind: pre_season` chips go in a separate strip labelled **"Earlier optical context, before the NISAR series begins"**. They are not a simultaneous radar observation and do not confirm flooding or transplanting.
- `kind: in_season` chips show their date and `days_from_radar` (signed, optical minus radar), e.g. "Optical 2026-08-11, +1 day from radar 2026-08-10".
- Show `evidence_gaps` as gaps. Never substitute another date or year.
- Scores, states and metrics are unchanged from the source export (checks in `EVIDENCE_MERGE.json`).
- Credit: Contains modified Copernicus Sentinel data 2026, processed via Microsoft Planetary Computer.

## Files
- `export_b51a2b4_20261114_234429_evidence_s2_evidence_0.2.0/`: load this instead of the original export. `SHA256SUMS` covers every file; `EVIDENCE_MERGE.json` is the merge report.
- `review_record/`: the reviewer's decisions (`review.json`) and the contact sheets reviewed, including the replacement chips.
