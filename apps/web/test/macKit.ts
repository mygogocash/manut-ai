// The stand-ins for the Your machines tests (a clock moved by hand, a stand-in passkey, a relay socket whose other end is a
// scripted Mac) are the shared client's (packages/machine-client/test/kit.ts), which its own tests use; the page's tests
// that stay here (the machines UI, and the page against the desktop's real `Server`) take the same ones.
export * from "../../../packages/machine-client/test/kit";
