// Shared test environment setup for Vitest unit tests.
// Keep this file side-effect-light; most tests should be pure unit tests
// against src/lib/scheduler and src/lib/ai (Mock provider), with no DB.

process.env.ENCRYPTION_KEY ??= "0000000000000000000000000000000000000000000000000000000000ab";
process.env.AI_DEFAULT_PROVIDER ??= "MOCK";
