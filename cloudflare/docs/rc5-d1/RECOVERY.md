# Recovery

Record and verify the active production version before publication. Worker rollback does not revert migration 0019; the additive index is compatible with older query shapes and may remain installed.

On regression, stop, preserve observations, inspect health, and request authorization before assigning traffic to the verified RC3 production version. Do not delete the index, alter migration history, rebuild rollups, use Time Travel or reset cursors automatically. Cache entries expire by bounded TTL.
