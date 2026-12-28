/**
 * Nigerian Pidgin (pcm) message catalog — covers nav + trade wizard strings.
 * Missing keys fall back to English automatically (see i18n/index.ts).
 */
const messages = {
  common: {
    loading: "E dey load…",
    retry: "Try again",
    cancel: "Cancel",
    confirm: "Confirm",
    save: "Save",
    continue: "Continue",
    back: "Go back",
    close: "Close",
    somethingWentWrong: "Something do mistake",
  },
  wallet: {
    connect: "Connect wallet",
    connecting: "E dey connect…",
    disconnect: "Disconnect",
    absentTitle: "Freighter no dey",
    absentBody: "Install Freighter browser extension make you connect your wallet.",
    absentCta: "Install Freighter",
    lockedTitle: "Freighter don lock",
    lockedBody: "Open Freighter extension and enter your password to continue.",
    lockedCta: "Unlock Freighter",
    rejectedTitle: "You reject the connection",
    rejectedBody: "You close the Freighter popup. Try again when you ready.",
    rejectedCta: "Try again",
    wrongNetworkTitle: "Wrong network",
    wrongNetworkBody: "Switch Freighter to {expected} to use innov8.",
    wrongNetworkCta: "Switch to {expected}",
    timeoutTitle: "Freighter no answer",
    timeoutBody: "The extension take too long. Reload and try again.",
    timeoutCta: "Try again",
  },
  trade: {
    // ── Wizard ─────────────────────────────────────────────────────────────
    createTitle: "Create trade",
    createSubtitle: "Lock farm commodity value inside cNGN escrow through NGN Path Payment",
    bulkCsvImport: "Bulk CSV import",
    skipToForm: "Jump to form content",
    stepDetails: "Details",
    stepNegotiation: "Negotiation",
    stepReview: "Review",
    stepN: "Step {n} of {total}",

    // ── Step 1 ──────────────────────────────────────────────────────────────
    commodity: "Commodity",
    selectCommodity: "Choose commodity",
    quantity: "Quantity",
    unit: "Unit",
    pricePerUnit: "Price per unit ({currency})",
    currency: "Currency",
    estimatedTotal: "Total estimate",
    sellerAddress: "Seller Stellar address",
    buyerAddress: "Buyer Stellar address",
    continueToNegotiation: "Continue to negotiation",

    // ── Status labels ───────────────────────────────────────────────────────
    status: {
      pending: "E dey pending",
      funded: "Funds don enter",
      inTransit: "Goods dey road",
      settled: "Trade don settle",
      disputed: "Dispute dey",
      cancelled: "E don cancel",
      draft: "Draft",
      delivered: "E don deliver",
      locked: "Funds don lock",
    },

    // ── Action button labels ────────────────────────────────────────────────
    action: {
      depositFunds: "Put money for escrow",
      confirmDelivery: "Confirm say goods reach",
      releaseFunds: "Release the money",
      releaseFundsShort: "Release money",
      initiateDispute: "Start dispute",
      raiseDispute: "Raise dispute",
      podVerification: "PoD Verification",
      viewContract: "See contract",
      acceptGoods: "Accept goods",
      processing: "E dey process…",
      confirming: "E dey confirm…",
      posting: "E dey post…",
      signing: "Sign & Release Money",
      signingDispute: "Sign & Raise Dispute",
    },

    // ── Page / section labels ───────────────────────────────────────────────
    label: {
      tradeDetails: "Trade Details",
      backToTrades: "Go back to Trades",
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
      buyerLossHelper: "Buyer own share of loss",
      sellerLossHelper: "Seller own share of loss",
      totalTradeValue: "Total Trade Value",
      amountHelper: "Total trade value",
      buyerHelper: "Buyer wallet address",
      sellerHelper: "Seller wallet address",
      actions: "Actions",
      tradeNotFound: "Trade no dey",
      noActionsObserver: "No action dey — you no be party for this trade.",
      tradeClosed: "This trade don {status}, no more action dey.",
      mediatorNote: "Mediation controls dey inside {link}.",
      mediatorPanelLink: "Mediator Panel",
      initiatedAt: "E start for {date}",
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
      noTradesTitle: "No trade dey yet",
      noTradesDescription:
        "Start by creating your first trade to begin settling agricultural transactions securely on the blockchain.",
      noTradesCta: "Create Your First Trade",
      createTrade: "Create Trade",
      tradeNotFound: "Trade no dey",
    },

    // ── Trade lifecycle timeline stage labels ──────────────────────────────
    timeline: {
      heading: "Trade Lifecycle",
      transactionHeading: "Transaction Timeline",
      timelineLabel: "Trade status timeline",
      stageActiveLabel: "Active",
      stageCurrentState: "CURRENT STATE",
      stage: {
        tradeCreatedTitle: "Trade Don Start",
        tradeCreatedDesc:
          "The trade don create and e dey wait for both parties to fund am.",
        escrowFundedTitle: "Escrow Don Fund",
        escrowFundedDesc:
          "Money don enter escrow contract and trade don active.",
        inTransitTitle: "Goods Dey Road",
        inTransitDesc:
          "Goods dey move. Buyer go confirm when e reach.",
        settledTitle: "Trade Don Settle",
        settledDesc:
          "Delivery don confirm and money don go to seller.",
      },
      stageStatus: {
        completed: "Don finish",
        current: "Current stage",
        pending: "E never reach",
      },
    },

    // ── Vault sidebar ───────────────────────────────────────────────────────
    vault: {
      vaultAmountLocked: "Amount Wey Lock for Vault",
      assetValue: "Asset Value",
      platformFee: "Platform Fee ({percent}%)",
      networkGasEst: "Network Gas Est.",
      smartContractSecured: "SMART CONTRACT DON SECURE AM",
      smartContractBody:
        "Money don lock by program. E go only release when multi-sig validate or shipment receipt don verify.",
      needHelp: "You need help?",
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
      heading: "Who dey do wetin for this trade",
      buyerName: "Buyer",
      buyerSummary:
        "E dey pay money into escrow and e go confirm delivery before money go release.",
      sellerName: "Seller",
      sellerSummary:
        "E go deliver the goods wey dem agree and go receive money when trade don confirm.",
      driverName: "Driver",
      driverSummary:
        "E dey move goods between parties and e go record the handover manifest.",
      mediatorName: "Mediator",
      mediatorSummary:
        "E go review dispute between buyer and seller and go give binding resolution.",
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
      placeholder: "Add note…",
      srLabel: "Add note (max {max} characters)",
      charRemaining: "{remaining} dey remain",
      charOverLimit: "{over} pass limit",
      post: "Post",
      postingLabel: "E dey post…",
      noNotes: "No note dey yet. Be the first to add one.",
      retryLabel: "Try again",
    },

    // ── Dispute verification modal ──────────────────────────────────────────
    dispute: {
      modalTitle: "Delivery Verification",
      uploadPrompt: "Upload video evidence before you proceed",
      acceptGoodsLabel: "Accept goods",
      raiseDisputeLabel: "Raise dispute",
      confirmAcceptTitle: "Confirm say you accept goods",
      confirmAcceptBody:
        "When you sign this transaction, e go call {fn} for innov8 escrow contract, e go release the money to seller. This action no fit undo.",
      confirmDisputeTitle: "Confirm Dispute",
      confirmDisputeBody:
        "When you sign this transaction, e go call {fn}, e go send the trade to mediator. Money go remain lock until dem resolve am.",
      backLabel: "Go back",
      signingMessage: "E dey wait for Freighter wallet signature…",
      fundsReleasedTitle: "Money Don Release",
      fundsReleasedBody:
        "The escrow don settle and money don go to seller.",
      viewTransaction: "See transaction",
      disputeSubmittedTitle: "Dispute Don Submit",
      disputeSubmittedBody:
        "Your dispute don submit and dem don route am to mediator.",
      closeLabel: "Close",
    },

    // ── Confirmation modal copy ─────────────────────────────────────────────
    confirmModal: {
      confirmDeliveryTitle: "Confirm say Goods Reach",
      confirmDeliveryMessage:
        "When you confirm delivery, e go signal say you don receive the goods. E go start the release pipeline and nobody fit undo am.",
      confirmDeliveryLabel: "Yes, Confirm say e reach",
      releaseFundsTitle: "Release Money",
      releaseFundsMessage:
        "When you release the money, e go transfer the escrow amount to seller. This action no fit reverse.",
      releaseFundsLabel: "Release Money",
      initiateDisputeTitle: "Start Dispute",
      initiateDisputeMessage:
        "When you start dispute, e go freeze this trade and notify mediator. Please give reason.",
      initiateDisputePlaceholder: "Describe the issue (min 10 characters)…",
      initiateDisputeLabel: "Start Dispute",
      disputeReasonAriaLabel: "Dispute reason",
      disputeReasonMinError: "Dispute reason must be at least 10 characters.",
    },
  },
} as const;

export default messages;
