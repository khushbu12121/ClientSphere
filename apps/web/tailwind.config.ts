import type { Config } from "tailwindcss";

export default {
  content: ["./src/**/*.{ts,tsx}"],
  darkMode: "class",
  theme: {
    extend: {
      fontFamily: { sans: ["Inter", "ui-sans-serif", "system-ui", "Segoe UI", "Roboto", "sans-serif"] },
      colors: {
        brand: { 50: "#eef4ff", 100: "#d9e6ff", 500: "#3b6ef6", 600: "#2856e8", 700: "#1f44c4" },
      },
    },
  },
  plugins: [],
} satisfies Config;
