# Item 238j5: a message to Manut has the room a picture or a PDF needs

A picture or a PDF of up to 3 MiB can be sent to Manut on Connected ([238j3](238j3-chat-route-file.md), [238j4](238j4-desktop-attach.md)), and the API takes it. The desktop's shell, which makes the app's requests, refused every body over 256 KiB except a face's, so one of more than about 190 KB never left the computer. Found on 26 Dec 2026 by reading the code beside item 383c3b; nobody had reported it.

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 26 Dec 2026 | `POST /v1/chat/messages` may carry the API's own limit for a message, 4,390,912 bytes, matched by method and exact path. Every other route keeps 256 KiB, and a member's face its own limit. This is the second exception to the 6 Dec row on the shell's limit in [238h](238h-member-face.md) | The API decides what a message may weigh. A body that nobody needs to be large should still be refused before it is sent | Claude | `MAX_MESSAGE_BODY` and `checked_body` in `apps/desktop/src-tauri/src/api_link.rs` |
| 26 Dec 2026 | A body over 32 KiB is no longer a line of the config that curl reads on its standard input. The config ends with `data-binary = "@-"`, and the body follows it there as it is | Some versions of curl take at most 100 KiB of one config line: 7.77.0 and 7.79.1 then make the request without its body, and 7.88.1 and 8.1.2 make none. It is so for a face of more than about 75 KB and for a long chat with a person's own key too, which had this fault already | Claude | `config_body` in `apps/desktop/src-tauri/src/api_link.rs`, used by `api_stream.rs` and `own_key.rs` too |
| 26 Dec 2026 | A request with a body over 256 KiB has a second more for each 64 KiB of it beside the 30 every request has, 97 for the largest | At half a megabit a second a picture takes longer to go up than the 30 seconds the whole request had, and Manut's answer needs its own | Claude | `time_to_send` in `apps/desktop/src-tauri/src/api_link.rs` |

Checked: a body of the full 4,390,912 bytes arrives whole at a stand-in server through the real curl, with curl 8.14.1 (this Mac's own) and 8.24.0. Of 7.64.1, 7.77.0, 7.79.1, 7.88.1, 8.1.2, 8.4.0 and 8.7.1 the code that reads a config and a body was read, and it takes the body that way in each; none of them was run.

Not verified: a real picture sent to the real service, which spends the owner's money; a Mac with one of the older versions; Windows and Linux, where Connected cannot keep a session yet.
