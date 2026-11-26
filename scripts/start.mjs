// Do not open the HTTP listener until migrations and schema verification succeed.
await import('../migrate.mjs')
if (!process.exitCode) await import('../dist/server.js')
