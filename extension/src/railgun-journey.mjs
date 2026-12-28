export const RAILGUN_FLOW = Object.freeze([
  {
    title: "Funding account",
    scope: "Public",
    body: "Start with native ETH in your funding account. You review the deposit amount and gas budget.",
  },
  {
    title: "Shield",
    scope: "Public → private",
    body: "The RAILGUN adapter wraps ETH and deposits it into your private balance in one transaction.",
  },
  {
    title: "Private balance",
    scope: "Local discovery",
    body: "Your device scans encrypted notes. Spendable funds are shown separately from the total balance while synchronization and proof checks finish.",
  },
  {
    title: "Withdraw",
    scope: "Broadcaster",
    body: "Review a fresh GHOST receiving address and the broadcaster fee. Your device creates the proof, then the broadcaster submits the withdrawal and pays its gas.",
  },
  {
    title: "Receive",
    scope: "Public transfer",
    body: "Native ETH arrives at the selected receiving address. GHOST keeps its payment envelope in your encrypted backup.",
  },
  {
    title: "Spend with GHOST",
    scope: "Post-quantum authorization",
    body: "Use the normal GHOST spend review to prove ownership, deploy the receiving account when needed, and execute the payment.",
  },
]);
