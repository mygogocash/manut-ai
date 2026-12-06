# ApprovalCard

The ask before anything public, costly or permanent. It goes through `packages/approval-core` and settles once.

- **Label**: the kind of action and who asks ("Send a LINE reply · from Mali"), in `aui-warning`.
- **What**: the exact action in `consequence` type (17px): the words that will be sent, the exact amount in satang shown as baht with two decimals, and who it goes to.
- **Buttons**: the primary names the action and the amount ("Pay ฿349.00"); then Change where it can be changed; then Not now. Delete uses the Danger button.
- **States**: waiting (amber edge, still), sent or approved (a quiet card with the time), declined, settled elsewhere ("Answered on your phone"), expired ("This ask expired at 18:00; ask again"). Once settled, the buttons go and never come back.
- It never animates: it appears and stays still (motion rule: money, approvals and errors do not bounce).
- The same card shows in the chat, on Needs you, on the phone's bottom sheet and on a web approve link.
