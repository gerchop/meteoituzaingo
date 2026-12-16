# Performance overhead

The observer uses JavaScript proxies around already-issued D1 statements. It performs no D1 query or write. Complexity is O(1) per statement and memory is bounded to one daily aggregate per isolate plus existing cache coalescing entries.

Logging occurs only on quota-state transitions plus the pre-existing 1% sampled event. Tests assert identical prepare/execute counts and validate 1, 10, 100, 500 and 1,000 visitor models. Local timings are CPU indicators, not billing measurements.
