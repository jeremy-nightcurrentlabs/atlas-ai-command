// What "atlas-server" says when it is ready: how to open Atlas from another computer. Atlas itself keeps listening
// on this computer only; SSH carries it. The port is the same on both ends, because Atlas refuses other addresses.
export function greeting(url: string, token: string, tokenFile: string, user: string, host: string, person: boolean): string {
  const port = new URL(url).port;
  return `
  Atlas is running on this computer.

  To open it from another computer:
  1. In a terminal on that computer, type this and leave it open:

       ssh -L ${port}:127.0.0.1:${port} ${user}@${host}

     (If the name ${host} is not found, use this computer's IP address.)
  2. In the browser there, open:

       ${url}/${person ? `?token=${token}` : ''}
${person ? `
  That address holds your sign-in key: do not share it.` : `
     and sign in with the key in ${tokenFile}`}
  Press Ctrl+C here to stop Atlas.
`;
}
