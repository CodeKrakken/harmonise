function assertControlledTestMode(enabled: boolean, _endpoint: string, _userId: string): void {
  if (enabled) throw new Error("Controlled test mode is unavailable in production builds.");
}

export { assertControlledTestMode };
