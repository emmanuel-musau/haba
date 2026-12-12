# App design

The visual system, screens, states and copy for Haba's app (#19, D30). Code is assembly from here: every screen, state and string is decided below. The issues that build it are #20 to #24 and #47.

## Rules
- No network name or badge anywhere in the UI. The wrong-network state reads "Your wallet is on a different network." Explorer links read "View on explorer".
- The outcome shows before every signature: what each party receives or pays, the protocol fee, the network fee, and any refundable ADA deposit locked or returned (D25).
- WCAG 2.2 AA: text at 4.5:1, large text and controls at 3:1, a visible focus ring, full keyboard use.
- Mobile layouts for the payee and public pages. Payer and guardian views are desktop first and work on a tablet.
- Inline panels and sheets, no modals.
- Light and dark themes both ship and follow the system setting.
- Every string comes from one copy module (`copy.ts`), taken from the copy deck below. No inline strings in components.

## Terms
The UI speaks like a payroll product. Code and `design.md` keep the protocol names.

| UI | Code and design.md | Meaning |
|---|---|---|
| Accrued this period | earned − vested (`earned`, `vested`, D5) | Pay built up in the current pay period to this second; stops while paused |
| Vested, ready to pay | vested − paid | Pay past a pay period end and not yet sent; what the next payout sends |
| Paid to date | `paid` | Already sent to the payee |
| Real-time balance | the lead figure, updated each second | Never "counter" |

The three figures add up to everything earned. A stream leads with accrued this period; one that vests as it accrues (every second, or hourly) or has ended leads with vested, ready to pay; one with nothing left leads with paid to date. The chart and its summary keep the running totals.
| Remaining in escrow | total − paid | Still held for the payee |
| Refundable ADA deposit | the ADA reserve (D10) | Returned to the payer when the stream ends |
| Add funds | TopUp | Payer only, scheduled streams only |
| Withdraw | a payout the payee submits (D23) | Optional; payouts are automatic |
| Reference | label (D16) | At most 64 bytes, public |
| Stream type: Scheduled / Hourly | `kind`: Continuous / Clocked (D29) | |
| Contracted hours | `work_ms` | |
| Every 5 days | every epoch (D6) | |
| Paid automatically | a payout by a payout agent | |
| Submitted by | the transaction's submitter | History column |
| Statement (CSV) | payslip export from `history(id)` | |
| Incoming payments / Outgoing payments / Streams you oversee | payee / payer / guardian views | Page titles |

Never in the UI: counter, earned, unlocked, claim, claimable, payday, a network name.

Open: the stream type Scheduled and the status Scheduled share a word. Check that each reads clearly where it appears.

## Visual system

### Colour
Each pay figure keeps one colour in the balance, tables, history and charts. Colour is never the only signal: each figure also has a fixed label, glyph and position.

| Role | Dark | Light | Contrast dark / light |
|---|---|---|---|
| bg | `#10131C` | `#ECEEF2` | ground |
| surface | `#181C28` | `#FFFFFF` | panels, tables |
| text | `#F1F3F8` | `#10131C` | 16.7 / 16.0 |
| text-2 | `#B7BED0` | `#444B61` | 10.0 / 7.5 |
| text-3 | `#98A1B8` | `#586077` | 7.2 / 5.4 |
| border-strong | `#68718C` | `#737B92` | 3.8 / 3.6 (inputs, parts) |
| accrued | `#A9DCE6` | `#0E5A6B` ink | 12.4 / 6.7 |
| vested | `#BCBFF7` | `#3E3FB5` ink | 10.5 / 7.0 |
| paid | `#D9BFAA` | `#7A4B2A` ink | 10.6 / 6.3 |
| payable now | `#F6F4EF` | white, ink outline | 17.2 |
| warning (paused) | `#F0C75E` | `#7A5A00` | 11.5 / 6.4 |
| danger (cancel, errors) | `#FFA698` | `#A5321F` | 9.9 / 6.8 |
| focus ring | `#BCBFF7` | `#3B3FD0` | 2 px, 2 px offset |

The pastels are fills for large panels with ink text on top. On the light ground they sit at 1.3 to 1.5:1, so a panel always carries an ink label and uses the darker ink shade for lines and small text.

Glyphs: accrued is a rising line, vested a step, paid a check in a disc, payable now an open square. Charts use the same glyphs on legends and line ends.

### Type
Plus Jakarta Sans for everything: 800 for headlines and figures, 400 to 600 for body and labels. Figures use tabular numerals (`font-feature-settings: "tnum"`), so the balance keeps its width as it updates.

| Style | Size / line height |
|---|---|
| display-l | 56 |
| title-l | 32 / 1.0 |
| title-m | 22 / 1.15 |
| body | 16 / 1.5 |
| small | 14 / 1.45 (labels, table cells, helper text) |
| micro | 12 / 1.4 (never smaller, never under 4.5:1) |

### Space, radius, motion
- Space: 4, 8, 12, 16, 24, 32, 48, 64. Touch targets 44 px.
- Radius: 8 control, 16 inner, 28 panel, pill.
- Motion: 120 ms hover, 220 ms panels, ease-out only. The balance never tweens. Skeletons appear after 200 ms and stay at least 400 ms. Reduced motion: none.

### Tailwind 4 theme
```css
@theme {
  --font-display: "Plus Jakarta Sans", sans-serif;
  --font-sans: "Plus Jakarta Sans", sans-serif;
  --color-ink-900: oklch(0.188 0.019 270);
  --color-ink-800: oklch(0.228 0.024 270);
  --color-powder: oklch(0.862 0.054 211);     /* accrued */
  --color-periwinkle: oklch(0.822 0.079 282); /* vested */
  --color-sand: oklch(0.821 0.041 61);        /* paid */
  --color-paper: oklch(0.967 0.007 89);       /* payable now */
  --radius-panel: 1.75rem;
  --radius-pill: 999px;
  --ease-out-quart: cubic-bezier(0.25, 1, 0.5, 1);
}
:root { --bg: oklch(0.949 0.006 265); --surface: #fff; --text: oklch(0.188 0.019 270); }
.dark { --bg: oklch(0.188 0.019 270); --surface: oklch(0.228 0.024 270); --text: oklch(0.964 0.007 269); }
```
The remaining roles in the colour table become tokens the same way.

## Real-time balance
- The lead figure updates every second in tabular numerals, decimals dimmed to 55%. 4 decimals on a stream page, 2 everywhere else.
- Beside it: the figures after the lead as tiles, and the next vesting date and amount with the percentage through the current period.
- Monthly shows the drift note (D6). Paused freezes the figure.
- The stream page chart draws accrued as a line, vested as steps and paid as dots.

## Screens
| Screen | Issue | Contents |
|---|---|---|
| Create a payment stream | #21 | Payee, amount, asset, length first; defaults per D27; more options: pay period, start and end dates, guardian, reference, stream type. Outcome panel beside the form. |
| Payroll run (CSV) | #21, cut-if-late | Upload, row checks inline, one asset per run, totals and fee, progress across transactions |
| Outgoing payments | #21 | Table: payee, reference, rate, accrued this period, vested ready to pay, paid to date, next vesting, status, actions; totals row; inline action panels with outcomes |
| Incoming payments | #22 | Stream cards with the balance, automatic payout note, withdraw panel with its collateral note, payout history, statement (CSV), cancel |
| Hourly streams | #47, cut-if-late | Clock in and out, session timer, worked time, hours remaining, notice at 23 hours |
| Streams you oversee | #23 | The outgoing table with pause, resume and cancel only; multisig approvals showing which credential must sign |
| Public stream page `/s/<id>` | #24 | No wallet; terms, balance, history (When, What happened, Amount, Submitted by, Link), the three notices: read from the chain, public, not audited |

Components: AppShell with RoleSwitch (one wallet can hold all three roles), WalletConnect, AccountMenu, AddressChip, RealtimeBalance, FigureTile, StatusPill, PeriodProgress, StreamChart, CreateStreamForm, PayPeriodPicker, StreamTypePicker, OutcomePanel, TxStepper, TxStatePanel, CsvUpload, CsvValidationTable, RunProgress, StreamTable, ActionPanel, PayeeStreamCard, WithdrawPanel, PayoutHistory, StatementExport, ClockControl, CancelStreamPanel, MultisigApprovals, PublicStreamPage, EmptyState, ErrorState, Skeleton.

## States
Every data view has: empty, loading (skeletons the size of the content), load failed with retry, wallet not connected, wrong network. Every signature runs: preview, waiting for signature, submitted (explorer link), confirmed, failed, declined.

| Status | Means |
|---|---|
| Active | Accruing |
| Paused | Accrual stopped; on resume the end date moves later by the time paused |
| Clocked in / Clocked out | Hourly streams |
| Scheduled | Starts later; nothing accrues until then |
| Ended | Fully paid; the public page stays open |
| Cancelled | Payee received everything accrued; the rest and the deposit went back to the payer |

## Copy deck

Copy states figures, dates, status facts, warnings and disclosures the user needs. It does not explain how the app works.
Placeholders are in braces. Times are 12-hour.

**Home:** Real-time balance · "{n} open streams" · Streams by status · Every open stream · "No open payment streams yet"

**Everywhere:** Connect wallet · Account menu · Payer · Payee · Guardian · Copy address · Copied · Copy link · View on explorer · Retry · Try again · "Amounts are in {ticker}."

**Create:** "Create a payment stream" · "Pay accrues every second and vests at the end of each pay period. You can pause or cancel at any time. Accrued pay cannot be reversed." · Payee: "The wallet address that receives pay. Paste an address or choose a saved reference." · Length: "Ends on {date} if it starts now." · "Defaults: starts now, pays monthly in 12 periods, and you are the guardian." · More options · Fewer options · Pay period: Every second · Weekly · Every 5 days · Monthly (12 equal periods) · "Monthly means 12 equal periods of about 30.4 days. Vesting dates can differ from calendar dates by up to two days." · "A 5-day period starts at the next period boundary." · Reference: "{n} of 64 bytes. Stored with the stream on the chain and visible to anyone." · Stream type: Scheduled · Hourly · "Contracted hours · Hourly rate: {rate} {ticker}. A session counts for at most 24 hours." · Review and sign

**Outcome before signing:** "What happens when you create this stream" · Streamed to {payee}, vesting {amount} each period · Protocol fee, charged once now · Network fee · Refundable ADA deposit, returned to you when the stream ends · Total due now, and {ada} ADA, of which {deposit} ADA is refundable · "Your wallet asks for one signature. Payouts carry no fee, so {payee} receives everything accrued."
- Cancel: "{payee} receives {amount} now. You receive {amount} and a {deposit} ADA deposit refund."
- Pause: "Accrual stops at {amount}. No funds move now. On resume, the end date moves later by the time paused."
- Resume: "{payee} starts accruing again. The end date moves later by the {n} days it was paused."
- Add funds: "You add {amount} to {reference}. The end date moves later by about {n} days. The amount already accrued to {payee} does not change."
- Steps: Preview · Signature · Submitted · Confirmed

**Payroll run:** One stream · Payroll run (CSV) · Download template · Replace file · {n} rows · {a} ready · {b} need fixing · "{n} rows need fixing. Correct them in your file and upload it again, or create the {a} valid streams now." · Create {a} valid streams · "You will sign {n} transactions. Each shows its outcome and network fee before you sign." · {i} of {n} confirmed · Transaction {i}: streams {a} to {b} · Queued · Waiting for signature · Submitted · Confirmed

**Outgoing payments:** Filters: All · Active · Paused · Scheduled · Ended · Totals, {n} streams · Remaining in escrow: {amount} {ticker} · Pause · Resume · Add funds · Cancel · Keep stream · View stream · Next vesting: {date} · As accrued, every second · Paused, since {date} · Done, paid {date} · "Add funds is not available on hourly streams."

**Incoming payments:** "Vested pay is sent automatically at the end of each pay period." · "Next vesting: {amount} on {date} · {pct} through period {i} of {n}" · "Withdraw now. Payouts are automatic. You can also withdraw vested pay yourself at any time." · "Withdrawing yourself requires ADA in your wallet as collateral. It is only taken if the transaction fails." · Payouts · Statement (CSV) · Paid automatically · "Cancel this stream. Cancelling pays you {amount} now, everything accrued to date. The remaining balance returns to the payer." · Cancel stream
- Hourly: Clock in · Clock out · This session · Worked time · Hours remaining · "Accrual is paused until you clock in." · "A session counts for at most 24 hours. You'll be notified at 23 hours." · "{n} minutes left in this session. Time after 24 hours is not counted. Clock out, then clock in to start a new session."

**Streams you oversee:** "You can pause, resume or cancel these streams. You cannot add funds, and accrued pay cannot be reversed." · "Only pause, resume and cancel are available here. Each action shows its outcome and network fee before your wallet asks for a signature." · "This guardian is a multisig. {k} of {n} credentials must approve." · Credential {i}, this wallet · Approved · Waiting · "One more credential must sign before the {action} can proceed. Share the transaction from your wallet." · Add your signature

**Public stream page:** Payer · Payee · Guardian · Asset · Pay period · Rate · Started · Ends · Next vesting · "Amounts and addresses are public. Anyone with this link can view them." · "The contract has not been independently audited. Use amounts you can afford to lose." · Stream · History events: Stream created · Paused · Resumed · Funds added · Cancelled · Payout · Clocked in · Clocked out · "No payment stream has this ID. Check the link." · "This stream could not be read. Check your connection, then try again."

**Empty, gate and transaction states:**
- Empty, payer: "Create your first stream. Pay salaries, contractors and retainers in stablecoins. Pay accrues every second and is paid out automatically."
- Empty, payee: "Incoming payments appear here. Payment streams sent to {address} appear here with their real-time balance."
- Not connected: "Connect a wallet to see your streams."
- Load failed: "Balances could not be loaded. Your streams are unaffected and continue to pay. Check your connection, then try again."
- Transaction: Review before you sign · Waiting for your signature · Submitted · Confirmed · "Stream created. Accrual has started."
- Ended: "Fully paid on {date}. {n} of {n} payouts sent."
- Cancelled: "Cancelled on {date}. {payee} received {amount} on top of the {amount} already paid. The payer received {amount} and a {deposit} ADA deposit refund."
- Scheduled: "Starts {date}, in {n} days."
- Paused: "Paused on {date}."

### Rejections
Shown inline, next to what caused them. The source is where the off-chain builders or the validator refuse.

| # | When | Copy | Source |
|---|---|---|---|
| 1 | Pause a stream already paused | This stream is already paused. | `control.ts` |
| 2 | Pause or resume by the wrong wallet | Only the payer or guardian can do this. | `spend.ak` |
| 3 | Add funds by the wrong wallet | Only the payer can add funds. | `spend.ak` |
| 4 | Cancel by the wrong wallet | Only the payer, guardian or payee can cancel. | `spend.ak` |
| 5 | Resume a stream that is not paused | This stream is not paused. | `control.ts` |
| 6 | Resume or clock in a few minutes too early | Available from {time}. Try again in a few minutes. | `control.ts` |
| 7 | Resume an hourly stream | An hourly stream restarts when the payee clocks in. | `control.ts` |
| 8 | Add funds to an hourly stream | Funds cannot be added to an hourly stream. | `control.ts` |
| 9 | Add funds that removes funds or moves the end earlier | Adding funds can only extend the end date. It cannot remove funds or bring the end date forward. | `control.ts` |
| 10 | Add funds that would lower what the payee has accrued | This change would reduce the amount already accrued to the payee. | `control.ts` |
| 11 | Clock in on a scheduled stream | Clock in is only available on hourly streams. | `control.ts` |
| 12 | Clock in while already clocked in | You are already clocked in. | `control.ts` |
| 13 | Clock in outside the window | Clock in is available from {start} to {end}. | `control.ts` |
| 14 | Clock out when not clocked in | You are not clocked in. | `control.ts` |
| 15 | Clock out that would leave accrued below paid | You cannot clock out yet. Try again in a few minutes. | `control.ts` |
| 16 | Reference longer than 64 bytes | References can be up to 64 bytes. This one is {n}. | `create.ts` |
| 17 | Wallet empty or short of funds | Your wallet needs {amount}, a refundable {deposit} ADA deposit and the network fee. | wallet balance |
| 18 | Script or multisig payer with no refund address | Add the address that receives refunds and the refundable ADA deposit. | `create.ts` |
| 19 | Fee settings unreadable | Haba cannot create streams right now. Existing streams continue to pay. | `create.ts` |
| 20 | Withdraw with nothing vested yet | Nothing to withdraw yet. The next {amount} vests on {date}. | payout due check (D9) |
| 21 | Withdraw without ADA for collateral | Withdrawing requires ADA in your wallet as collateral. It is only taken if the transaction fails. | wallet balance |
| 22 | Mixed assets in one CSV run | A payroll run uses one asset. Split these rows into separate runs. | D14 |
| 23 | CSV row invalid | Row {n}: {field} {problem}. | CSV checks |
| 24 | Signature declined | You declined in your wallet. Nothing was sent. | wallet |
| 25 | Submission failed | The transaction was not completed. Nothing changed. {reason} | node or wallet |
| 26 | Wallet on a different network | Your wallet is on a different network. Switch networks in your wallet, then try again. | wallet |

## Open
- Mock figures (network fees, per-stream deposits) are placeholders. The app shows the real values from transaction evaluation (D25) and `reserveRequired`.
- The protocol fee is charged on top of the streamed amount: the escrow holds the full total and the treasury output is separate (`off-chain/src/create.ts`).
