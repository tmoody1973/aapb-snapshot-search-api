/**
 * mysql2 3.x reads ?ssl=... in a URL as a *named profile* and fails on
 * '{"rejectUnauthorized":true}', which is how the managed TiDB URL is written.
 * Strip it from the URL and pass the equivalent ssl option instead.
 */
export function dbConnectOptions(url = process.env.DATABASE_URL ?? "") {
  if (!url) throw new Error("DATABASE_URL is required");
  const u = new URL(url);
  const ssl = u.searchParams.get("ssl");
  u.searchParams.delete("ssl");
  return { uri: u.toString(), ssl: ssl ? { rejectUnauthorized: !/false/i.test(ssl) } : undefined };
}
