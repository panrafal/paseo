import { z } from "zod";

/** Where a Claude Code login lives. A locator only: it never carries a credential. */
export const inputSchema = z
  .object({
    /** The Claude Code executable that owns the login. */
    command: z.string().min(1),
    home: z.string().min(1),
    /** `CLAUDE_CONFIG_DIR`, when the login uses one. */
    configDir: z.string().min(1).optional(),
    /** `CLAUDE_SECURESTORAGE_CONFIG_DIR`; an empty string selects the default Keychain entry. */
    secureStorageDir: z.string().optional(),
    accountKey: z.string().min(1),
  })
  .strict();
export type UsageInput = z.infer<typeof inputSchema>;
