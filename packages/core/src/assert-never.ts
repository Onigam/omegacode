/** The `default` branch of an exhaustive `switch`: a compile error when a variant is missed. */
export function assertNever(value: never): never {
  throw new Error(`Unhandled variant: ${JSON.stringify(value)}`);
}
