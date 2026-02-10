let hasPrintedStartupBanner = false;
const OVERSEER_VERSION = "v0.1.0";

export function printStartupBanner(): void {
  if (hasPrintedStartupBanner) {
    return;
  }
  hasPrintedStartupBanner = true;

  console.log(`
==================================================
 ██████╗ ██╗   ██╗███████╗███████╗███████╗██████╗ 
██╔═══██╗██║   ██║██╔════╝██╔════╝██╔════╝██╔══██╗
██║   ██║██║   ██║█████╗  █████╗  █████╗  ██████╔╝
██║   ██║╚██╗ ██╔╝██╔══╝  ██╔══╝  ██╔══╝  ██╔══██╗
╚██████╔╝ ╚████╔╝ ███████╗███████╗███████╗██║  ██║
 ╚═════╝   ╚═══╝  ╚══════╝╚══════╝╚══════╝╚═╝  ╚═╝
==================================================

`);
  console.log("OverseerAi is a deterministic agent workforce engine.");
  console.log("It combines human-in-the-loop governance with policy enforcement.");
  console.log(`Version: ${OVERSEER_VERSION}`);
  console.log("Built by @remotesimple (X)");
  console.log(`==================================================
    
    `);
}
