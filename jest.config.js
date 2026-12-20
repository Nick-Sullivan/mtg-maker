// Tests run in Node against src/test/scryfall's fake Scryfall, so no network
// or browser environment is needed.
export default {
  testEnvironment: "node",
  testMatch: ["<rootDir>/src/**/*.test.ts"],
  restoreMocks: true,
  transform: {
    "^.+\\.tsx?$": [
      "ts-jest",
      {
        // The app's tsconfig targets Vite (ESM, bundler resolution), which
        // Jest can't load, so compile tests to CommonJS instead
        tsconfig: {
          module: "commonjs",
          moduleResolution: "node",
          target: "ES2022",
          esModuleInterop: true,
          strict: true,
          isolatedModules: true,
          jsx: "react-jsx",
        },
      },
    ],
  },
};
