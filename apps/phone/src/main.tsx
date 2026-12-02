const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root");

// The spike build (`VITE_PHONE_SPIKE=1`) runs item 240's checks in place of the app. Vite writes the variable into the
// build as a constant, so in any other build this branch and the spike's code are left out of the bundle.
if (import.meta.env.VITE_PHONE_SPIKE === "1") {
  void import("../spike/main").then(({ runSpike }) => runSpike(root));
} else {
  root.textContent = "Manut AI";
}
