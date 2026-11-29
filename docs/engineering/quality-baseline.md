# Extraction quality baseline

Before extraction, `pnpm test:unit` in platform passed 76 tests in 13 files, with 14 database-dependent tests skipped in two files (90 tests total). No database test pass was inferred from that baseline.

After extraction, backend tests live in Mettle and UI tests live in platform. New Soul, client, renderer, retry/deletion, RLS, TLS and BE boundary tests supplement them. See [implementation status](implementation-status.md) for the exact final commands and observed results. Counts cannot be compared by repository alone because ownership moved.

The first browser failure came from running two suites against one shared server/output directory. Re-runs were sequential and account artifacts now have a separate ignored directory. Out-of-date registration selectors were updated to follow the existing tier choice UI. The new flow then caught the empty-JSON DELETE bug; it was fixed with a regression test. The HTTPS journey caught the unsynchronised identity redirect allowlist; setup now updates exact approved origins, covered by a separate test.
