import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}", "./lib/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        brand: {
          50: "#f3f9ff",
          100: "#e6f1ff",
          200: "#c6dfff",
          300: "#9bc7ff",
          400: "#66a6ff",
          500: "#387ff5",
          600: "#245fd6",
          700: "#1e4bad",
          800: "#1f4188",
          900: "#21396d"
        },
        accent: {
          50: "#fff5ec",
          100: "#ffe9d4",
          200: "#ffd0a8",
          300: "#ffaf72",
          400: "#ff8442",
          500: "#ff6422",
          600: "#f34812",
          700: "#ca340f",
          800: "#a02a14",
          900: "#822715"
        }
      },
      boxShadow: {
        soft: "0 12px 40px rgba(27, 66, 153, 0.22)"
      }
    }
  },
  plugins: []
};

export default config;

