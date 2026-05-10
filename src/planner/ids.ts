export function newClientId(): string {
  return crypto.randomUUID();
}
