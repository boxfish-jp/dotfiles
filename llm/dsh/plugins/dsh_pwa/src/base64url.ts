const BASE64URL_PATTERN = /^[A-Za-z0-9_-]*$/u;

export const encodeBase64Url = (value: Buffer): string =>
  value
    .toString("base64")
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/u, "");

export const decodeBase64Url = (value: string): Buffer | undefined => {
  if (!BASE64URL_PATTERN.test(value) || value.length % 4 === 1)
    return undefined;
  const padding = "=".repeat((4 - (value.length % 4)) % 4);
  const decoded = Buffer.from(
    value.replaceAll("-", "+").replaceAll("_", "/") + padding,
    "base64",
  );
  return encodeBase64Url(decoded) === value ? decoded : undefined;
};
