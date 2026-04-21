window.APP_CONFIG = Object.assign(
  {
    firebase: {
      apiKey: "",
      authDomain: "",
      projectId: "",
      storageBucket: "",
      messagingSenderId: "",
      appId: ""
    },
    appsScript: {
      webAppUrl: ""
    },
    demoAuthor: {
      id: "demo-author",
      name: "מרצה לדוגמה",
      email: "demo@example.com"
    },
    useLocalDemoIfConfigMissing: true
  },
  window.APP_CONFIG || {}
);
