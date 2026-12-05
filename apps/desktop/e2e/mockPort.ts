// The mock bridge's port, read once and the same way by every browser spec. It comes from MANUT_MOCK_PORT, which a
// person or a runner sets, and it goes into a WebSocket or fetch address, so it is parsed as an integer and refused unless
// it is a port from 1024 up (CodeQL alert 66, js/request-forgery). The host is never taken from the environment: a spec
// builds its address from 127.0.0.1 and this port, so nothing the variable holds can point a request elsewhere.

/** The port the mock bridge listens on when the variable is unset or not a port from 1024 to 65535 (worker 0's, as in standIns.ts). */
export const DEFAULT_MOCK_PORT = 5308;

/** The port a MANUT_MOCK_PORT value names: only digits, an integer from 1024 to 65535, else the default. */
export function mockPort(value: string | undefined): number {
  if (value === undefined || !/^[0-9]{1,5}$/.test(value.trim())) return DEFAULT_MOCK_PORT;
  const port = Number(value.trim());
  return Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : DEFAULT_MOCK_PORT;
}

/** The only host a spec reaches the mock bridge on. */
export const MOCK_HOST = "127.0.0.1";

/** This process's mock bridge port (playwright.config.ts writes each worker's own into MANUT_MOCK_PORT before a spec loads). */
export const MOCK_PORT = mockPort(process.env.MANUT_MOCK_PORT);
