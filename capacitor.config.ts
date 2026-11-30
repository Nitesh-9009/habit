import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "app.dailyhabits.tracker",
  appName: "Daily Habits",
  webDir: "dist",
  plugins: {
    LocalNotifications: {
      smallIcon: "ic_stat_habit",
      iconColor: "#8cc9a7",
    },
  },
};

export default config;
