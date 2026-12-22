// Keeps the repository-root `npm run lint` (CLI only) out of the desktop app and its build output.
// The desktop sources are checked by `tsc` as part of `npm run build`.
export default [{ ignores: ['**'] }]
