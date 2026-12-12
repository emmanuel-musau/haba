// The app reads its origin to reach the Koios forward.
globalThis.location ??= new URL("http://localhost:5173") as unknown as Location;
