// Load an optional .env file (Node 20.12+). Imported first so DB_PATH,
// SUPABASE_* and VAPID_* are set before the other server modules read them.
try {
  process.loadEnvFile?.();
} catch {
  // No .env file: variables from the environment still apply.
}
