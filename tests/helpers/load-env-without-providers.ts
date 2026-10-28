// Integration tests need DATABASE_URL etc. from .env, but must never see provider keys.
// ES imports run in order, so this is deterministic (separate setup files may run concurrently).
import "dotenv/config";
import "./clear-provider-env";
