/* ------------------------------------------------------------------
   CCF Kawit MoveMent – site configuration
   Edit this file only. No other code changes are needed for these.
------------------------------------------------------------------- */
window.APP_CONFIG = {
  // Paste your Apps Script Web App URL here (ends with /exec). The site needs it to work.
  // Or leave this empty and build with: node tools/build.js --api-url=https://script.google.com/macros/s/XXXX/exec
  API_URL: "",

  // Options for the "Life Stage" dropdown. Edit to match your church's terms.
  LIFE_STAGES: [
    "Student",
    "Single Professional",
    "Married",
    "Married with Kids",
    "Solo Parent",
    "Senior",
    "Others"
  ],

  // Suggestions for "How did you hear about Movement?" (people can still type their own).
  HEARD_ABOUT: [
    "Invited by a friend",
    "Invited by family",
    "Facebook / Social media",
    "CCF Sunday Service",
    "D-Group",
    "Walk-in"
  ],

  // Kiosk mode: open the site with ?kiosk=1 to auto-reset to the home screen.
  KIOSK_RESET_SECONDS: 10
};
