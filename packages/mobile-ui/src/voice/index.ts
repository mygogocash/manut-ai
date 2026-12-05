// The web app's voice engine (item 346a), apart from the package's main entry so that only a host that offers a microphone
// takes it: `/app/` gives `webSpeechVoice()` as its MobileHost's `voice`; the iPhone gives its own plugin's.
export { webRefusal, webSpeechEars, webSpeechVoice } from "./webSpeech";
