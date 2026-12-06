# Button

A button does one thing, and its label says that thing.

- **Primary** (`.m-btn.pri`): the one action this view is for. One per view, and on an approval it names the action and the amount: "Pay ฿349.00", never "OK" or "Confirm".
- **Secondary** (`.m-btn`): the other choices. **Ghost** (`.ghost`): "Not now", "Cancel", toolbar buttons.
- **Danger** (`.danger`, `--aui-red`): only for deleting. Red never means anything else.
- **Busy** (`.busy` + `disabled`): the label turns into the ongoing verb ("Sending"). Spinner is the one loop allowed on a button.
- Height `size-button` (34px); the press area is padded to `size-pressArea` (44px). Press shrinks to 97% for 0.2s. Focus ring: 2px `--aui-focus`, offset 2px, no transition.
- Thai labels stay short verbs: ส่งเลย, แก้, ไว้ก่อน. No ค่ะ or ครับ.

ui-kit: `.btn`, `.btn.dark`, `.btn.ghost`, `.ib`.
