// The helper lives in the shared package so that package can use it too.
// Imported from its file, not the package's front door: the front door also
// exports the RTK Query base, which server code that only wants this helper
// should not load.
// eslint-disable-next-line no-restricted-imports
export { lazyImport } from "@/modules/shared/lazy-import";
