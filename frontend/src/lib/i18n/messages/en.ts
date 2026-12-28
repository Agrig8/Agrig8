/**
 * Base (en-NG) message catalog. This is the source of truth for user-facing
 * copy — see `frontend/docs/i18n.md` for how to add strings and contribute
 * translations. Keys are dot-namespaced by feature area.
 */
const messages = {
  common: {
    loading: "Loading…",
    retry: "Retry",
    cancel: "Cancel",
    confirm: "Confirm",
    save: "Save",
    continue: "Continue",
    back: "Back",
    close: "Close",
    somethingWentWrong: "Something went wrong",
  },
  wallet: {
    connect: "Connect wallet",
    connecting: "Connecting…",
    disconnect: "Disconnect",
    absentTitle: "Freighter not detected",
    absentBody: "Install the Freighter browser extension to connect your wallet.",
    absentCta: "Install Freighter",
    lockedTitle: "Freighter is locked",
    lockedBody: "Open the Freighter extension and enter your password to continue.",
    lockedCta: "Unlock Freighter",
    rejectedTitle: "Connection request declined",
    rejectedBody: "You dismissed the Freighter popup. Try again when you're ready.",
    rejectedCta: "Try again",
    wrongNetworkTitle: "Wrong network selected",
    wrongNetworkBody: "Switch Freighter to {expected} to use innov8.",
    wrongNetworkCta: "Switch to {expected}",
    timeoutTitle: "Freighter didn't respond",
    timeoutBody: "The extension took too long to answer. Reload and try again.",
    timeoutCta: "Try again",
  },
  trade: {
    // ── Wizard ─────────────────────────────────────────────────────────────
    createTitle: "Create Trade",
    createSubtitle: "Lock agricultural commodity value into cNGN escrow via NGN Path Payment",
    bulkCsvImport: "Bulk CSV import",
    skipToForm: "Skip to form content",
    stepDetails: "Details",
    stepNegotiation: "Negotiation",
    stepReview: "Review",
    stepN: "Step {n} of {total}",

    // ── Step 1 ──────────────────────────────────────────────────────────────
    commodity: "Commodity",
    selectCommodity: "Select commodity",
    quantity: "Quantity",
    unit: "Unit",
    pricePerUnit: "Price per unit ({currency})",
    currency: "Currency",
    estimatedTotal: "Estimated total",
    sellerAddress: "Seller Stellar address",
    continueToNegotiation: "Continue to negotiation",

    // ── Status labels ───────────────────────────────────────────────────────
    status: {
      pending: "Pending",
      funded: "Funded",
      inTransit: "In Transit",
      settled: "Settled",
      disputed: "Disputed",
      cancelled: "Cancelled",
      draft: "Draft",
      delivered: "Delivered",
      locked: "Funds Locked",
    },

    // ── Action button labels ────────────────────────────────────────────────
    action: {
      depositFunds: "Deposit Funds",
      confirmDelivery: "Confirm Delivery",
      releaseFunds: "Release Funds",
      releaseFundsShort: "Release Funds",
      initiateDispute: "Initiate Dispute",
      raiseDispute: "Raise Dispute",
      podVerification: "PoD Verification",
      viewContract: "View Contract",
      acceptGoods: "Accept Goods",
      processing: "Processing…",
      confirming: "Confirming…",
      posting: "Posting…",
      signing: "Sign & Release Funds",
      signingDispute: "Sign & Raise Dispute",
    },

    // ── Page / section labels ───────────────────────────────────────────────
    label: {
      tradeDetails: "Trade Details",
      backToTrades: "Back to Trades",
      tradeId: "Trade ID",
      created: "Created: {date}",
      updated: "Updated: {date}",
      yourRole: "Your role: {role}",
      walletBalance: "Wallet Balance",
      contractState: "Contract State",
      offChain: "Off-chain (Prisma):",
      onChain: "On-chain (Soroban):",
      amount: "Amount",
      buyer: "Buyer",
      seller: "Seller",
      buyerLossRatio: "Buyer Loss Ratio",
      sellerLossRatio: "Seller Loss Ratio",
      buyerLossHelper: "Buyer's share of loss",
      sellerLossHelper: "Seller's share of loss",
      totalTradeValue: "Total Trade Value",
      amountHelper: "Total trade value",
      buyerHelper: "Buyer wallet address",
      sellerHelper: "Seller wallet address",
      actions: "Actions",
      tradeNotFound: "Trade not found",
      noActionsObserver: "No actions available — you are not a party to this trade.",
      tradeClosed: "This trade is {status} and no further actions are available.",
      mediatorNote: "Mediation controls are available in the {link}.",
      mediatorPanelLink: "Mediator Panel",
      initiatedAt: "Initiated {date}",
      counterparty: "Counterparty",
      amountHeader: "Amount",
      statusHeader: "Status",
      createdHeader: "Created",
      idHeader: "ID",
      pageOf: "Page {page} of {total}",
      previous: "Previous",
      next: "Next",
    },

    // ── Filter tab labels (trade list) ─────────────────────────────────────
    filter: {
      all: "All",
      active: "Active",
      pending: "Pending",
      completed: "Completed",
      disputed: "Disputed",
    },

    // ── Empty / error states ────────────────────────────────────────────────
    empty: {
      noTradesTitle: "No trades yet",
      noTradesDescription:
        "Get started by creating your first trade to begin settling agricultural transactions securely on the blockchain.",
      noTradesCta: "Create Your First Trade",
      createTrade: "Create Trade",
      tradeNotFound: "Trade not found",
    },

    // ── Trade lifecycle timeline stage labels ──────────────────────────────
    timeline: {
      heading: "Trade Lifecycle",
      transactionHeading: "Transaction Timeline",
      timelineLabel: "Trade status timeline",
      stageActiveLabel: "Active",
      stageCurrentState: "CURRENT STATE",
      stage: {
        tradeCreatedTitle: "Trade Created",
        tradeCreatedDesc:
          "The trade has been created and is awaiting funding from both parties.",
        escrowFundedTitle: "Escrow Funded",
        escrowFundedDesc:
          "Funds have been deposited into the escrow contract and the trade is active.",
        inTransitTitle: "In Transit",
        inTransitDesc:
          "Goods are being transported. The buyer will confirm delivery.",
        settledTitle: "Settled",
        settledDesc:
          "Delivery confirmed and funds have been released to the seller.",
      },
      stageStatus: {
        completed: "Completed",
        current: "Current stage",
        pending: "Upcoming",
      },
    },

    // ── Vault sidebar ───────────────────────────────────────────────────────
    vault: {
      vaultAmountLocked: "Vault Amount Locked",
      assetValue: "Asset Value",
      platformFee: "Platform Fee ({percent}%)",
      networkGasEst: "Network Gas Est.",
      smartContractSecured: "SMART CONTRACT SECURED",
      smartContractBody:
        "Funds are programmatically locked. Release occurs only upon multi-sig validation or verified shipment receipt.",
      needHelp: "Need Help?",
      disputeResolution: "Dispute Resolution",
      openTicket: "Open Ticket",
    },

    // ── Financial summary ───────────────────────────────────────────────────
    financial: {
      heading: "Financial Summary",
      allAmountsIn: "All amounts in cNGN",
      stellarPathPayment: "Stellar Path Payment",
    },

    // ── Contract info panel ─────────────────────────────────────────────────
    contract: {
      heading: "Contract Details",
      contractId: "Contract ID",
      incoterms: "Incoterms",
      originPort: "Origin Port",
      destPort: "Dest. Port",
      eta: "ETA",
      carrier: "Carrier",
      buyerWallet: "Buyer Wallet",
      sellerWallet: "Seller Wallet",
      lossRatios: "Loss Ratios",
      destination: "DESTINATION",
      liveTracking: "LIVE TRACKING",
      trackingNumber: "Tracking #: {number}",
    },

    // ── Parties panel ───────────────────────────────────────────────────────
    parties: {
      heading: "Trade Parties",
      theBuyer: "THE BUYER",
      theSeller: "THE SELLER",
      trustScore: "Trust Score",
    },

    // ── Role guide ──────────────────────────────────────────────────────────
    roleGuide: {
      heading: "Who does what in this trade",
      buyerName: "Buyer",
      buyerSummary:
        "Pays into escrow and confirms delivery before funds are released.",
      sellerName: "Seller",
      sellerSummary:
        "Delivers the agreed goods and receives funds once the trade is confirmed.",
      driverName: "Driver",
      driverSummary:
        "Moves goods between parties and records the handover manifest.",
      mediatorName: "Mediator",
      mediatorSummary:
        "Reviews disputes between buyer and seller and issues a binding resolution.",
    },

    // ── Timeline event actor labels ─────────────────────────────────────────
    actor: {
      system: "System",
      buyer: "Buyer",
      seller: "Seller",
      driver: "Driver",
    },

    // ── Timeline event status badge ─────────────────────────────────────────
    eventStatus: {
      active: "Active",
    },

    // ── Notes panel ─────────────────────────────────────────────────────────
    notes: {
      heading: "Trade Notes",
      placeholder: "Add a note…",
      srLabel: "Add a note (max {max} characters)",
      charRemaining: "{remaining} remaining",
      charOverLimit: "{over} over limit",
      post: "Post",
      postingLabel: "Posting…",
      noNotes: "No notes yet. Be the first to add one.",
      retryLabel: "Retry",
    },

    // ── Dispute verification modal ──────────────────────────────────────────
    dispute: {
      modalTitle: "Delivery Verification",
      uploadPrompt: "Upload video evidence before proceeding",
      acceptGoodsLabel: "Accept Goods",
      raiseDisputeLabel: "Raise Dispute",
      confirmAcceptTitle: "Confirm Goods Acceptance",
      confirmAcceptBody:
        "Signing this transaction will call {fn} on the innov8 escrow contract, releasing locked funds to the seller. This action is irreversible.",
      confirmDisputeTitle: "Confirm Dispute",
      confirmDisputeBody:
        "Signing this transaction will call {fn}, routing the trade to a mediator. Funds remain locked until resolution.",
      backLabel: "Back",
      signingMessage: "Waiting for Freighter wallet signature…",
      fundsReleasedTitle: "Funds Released",
      fundsReleasedBody:
        "The escrow has been settled and funds released to the seller.",
      viewTransaction: "View transaction",
      disputeSubmittedTitle: "Dispute Submitted",
      disputeSubmittedBody:
        "Your dispute has been submitted and routed to a mediator.",
      closeLabel: "Close",
    },

    // ── Confirmation modal copy ─────────────────────────────────────────────
    confirmModal: {
      confirmDeliveryTitle: "Confirm Delivery",
      confirmDeliveryMessage:
        "Confirming delivery signals that you have received the goods. This triggers the release pipeline and cannot be undone.",
      confirmDeliveryLabel: "Yes, Confirm Delivery",
      releaseFundsTitle: "Release Funds",
      releaseFundsMessage:
        "Releasing funds will transfer the escrowed amount to the seller. This action is irreversible.",
      releaseFundsLabel: "Release Funds",
      initiateDisputeTitle: "Initiate Dispute",
      initiateDisputeMessage:
        "Initiating a dispute will freeze this trade and notify a mediator. Please provide a reason.",
      initiateDisputePlaceholder: "Describe the issue (min 10 characters)…",
      initiateDisputeLabel: "Initiate Dispute",
      disputeReasonAriaLabel: "Dispute reason",
      disputeReasonMinError: "Dispute reason must be at least 10 characters.",
    },
  },
} as const;

export default messages;
