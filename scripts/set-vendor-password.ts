/**
 * Set a password for existing vendor owners without sending email.
 *
 * pnpm vendor:set-password --email owner@example.com --password 'your-password'
 * Repeat --email to use the same password for several selected vendors.
 * --verify-email also marks unreachable demo email addresses as verified.
 * VENDOR_PASSWORD may supply the password instead of --password.
 */
import { parseArgs } from "node:util";

async function main() {
  const { values } = parseArgs({
    options: {
      email: { type: "string", multiple: true },
      password: { type: "string" },
      "verify-email": { type: "boolean", default: false },
      help: { type: "boolean", short: "h" },
    },
  });

  if (values.help) {
    console.log(`Usage: pnpm vendor:set-password --email owner@example.com --password 'your-password' [--verify-email]

Repeat --email for multiple vendor owners, or run separately for different passwords.
VENDOR_PASSWORD can supply the password instead of --password.
--verify-email marks selected demo email addresses as verified without sending email.
Uses the database configured in .env / .env.local. Store approval is managed in Admin.`);
    return;
  }

  const password = values.password ?? process.env.VENDOR_PASSWORD;
  if (!values.email?.length || !password) {
    throw new Error("Provide --email and --password (or VENDOR_PASSWORD). See --help.");
  }

  // Keep --help and argument errors independent of the database configuration.
  const { connectDB, disconnectDB, mongoose } = await import("@/lib/db");
  try {
    await connectDB();
    const db = mongoose.connection.db;
    if (!db) throw new Error("Database not connected");
    const { setVendorPasswords } = await import("./lib/vendor-password");
    console.log(`Setting passwords in database: ${db.databaseName}`);
    await setVendorPasswords(db, {
      emails: values.email,
      password,
      verifyEmail: values["verify-email"],
    });
  } finally {
    await disconnectDB();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Could not set vendor password.");
  process.exitCode = 1;
});
