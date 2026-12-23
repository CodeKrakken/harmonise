import { fixtureEmail, loadMailbox, verifyMailbox } from "./mailbox.mjs";

const role = process.argv[2];
try {
  const email = fixtureEmail(role);
  const mailbox = loadMailbox(role, email);
  await verifyMailbox(role, email, mailbox);
  console.log(`${role} ${mailbox.provider} mailbox identity and read access verified.`);
} catch (error) {
  const message = error instanceof Error ? error.message : "";
  const safe = /^(Choose band, promoter or venue\.|A required private configuration file is missing\.|Mailbox configuration must be an owner-only regular file\.|Mailbox authorization (is missing|is invalid|does not match|failed) for (band|promoter|venue)(;.*)?\.|The (band|promoter|venue) (Gmail|Microsoft) account does not match its fixture\.|Mailbox API request failed \(HTTP \d+\)\.|Mailbox API request failed due to a network or timeout error\.|Mailbox API returned an invalid response\.)$/;
  console.error(safe.test(message) ? message : "Mailbox check failed; check the role and private configuration.");
  process.exitCode = 1;
}
