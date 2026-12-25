import { STRINGS, type UiLanguage } from "../shared/i18n";

let current: UiLanguage = "en";

/** The plugin-wide language, kept in step with the saved settings. */
export const setLanguage = (language: UiLanguage) => {
  current = language;
};
export const language = () => current;
export const t = () => STRINGS[current];
