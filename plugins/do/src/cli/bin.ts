// Entry point of the bundled `do` CLI.

import { CliError, main } from "./main.ts";
import { StoreError } from "./store.ts";

main(process.argv.slice(2)).catch((error: unknown) => {
  const known = error instanceof CliError || error instanceof StoreError;
  process.stderr.write(`do: ${known ? (error as Error).message : String((error as Error).stack ?? error)}\n`);
  process.exit(1);
});
