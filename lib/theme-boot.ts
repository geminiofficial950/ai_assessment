export const THEME_KEY = "stella-theme";

/** Runs before first paint (inlined in the root layout) so the saved theme never flashes. */
export const THEME_BOOT = `try{var t=localStorage.getItem("${THEME_KEY}");if(t==="dark"||t==="light")document.documentElement.dataset.theme=t;}catch(e){}`;
