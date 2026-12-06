const serverUrl = process.env.CAPACITOR_SERVER_URL || "https://harmonix-ai-eight.vercel.app";

const config = {
  appId: "com.harmonixar.app",
  appName: "HARMONIX-AR",
  webDir: "out",
  server: {
    url: serverUrl,
    cleartext: serverUrl.startsWith("http://"),
  },
  android: {
    allowMixedContent: serverUrl.startsWith("http://"),
    webContentsDebuggingEnabled: false,
  },
};

export default config;
