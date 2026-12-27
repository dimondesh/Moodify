/** One look for every email. Tables and inline styles: mail apps ignore most of CSS. */
const SITE = "https://moodify-music.com";
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

/** All arguments are our own strings, never user input: they go into the HTML as they are. */
export const renderEmail = ({ title, text, code, note }) => `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"></head>
<body style="margin:0;padding:0;background:#f4f4f5">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#f4f4f5">
<tr><td align="center" style="padding:32px 16px;font-family:${FONT}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:440px">
<tr><td style="padding:0 4px 20px">
<img src="${SITE}/email-logo.png" width="40" height="40" alt="" style="vertical-align:middle">
<span style="vertical-align:middle;padding-left:4px;font-size:17px;font-weight:700;color:#18181b">Moodify Music</span>
</td></tr>
<tr><td bgcolor="#ffffff" style="border:1px solid #e4e4e7;border-radius:16px;padding:32px 28px">
<h1 style="margin:0 0 12px;font-size:22px;line-height:1.3;color:#18181b">${title}</h1>
<p style="margin:0;font-size:15px;line-height:1.6;color:#3f3f46">${text}</p>
${
  code
    ? `<p style="margin:24px 0 0;padding:18px 0;text-align:center;background:#f5f3ff;border:1px solid #ddd6fe;border-radius:12px;font-size:32px;font-weight:700;letter-spacing:8px;color:#5b21b6">${code}</p>`
    : ""
}
${note ? `<p style="margin:20px 0 0;font-size:13px;line-height:1.5;color:#71717a">${note}</p>` : ""}
</td></tr>
<tr><td style="padding:20px 4px 0;font-size:12px;color:#71717a">
<a href="${SITE}" style="color:#7b39ec;text-decoration:none">moodify-music.com</a>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
