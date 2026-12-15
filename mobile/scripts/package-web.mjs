import { cpSync, readFileSync, writeFileSync } from 'node:fs';

cpSync('web-assets', 'dist/web', { recursive: true });
const file = 'dist/web/index.html';
const html = readFileSync(file, 'utf8');
if (!html.includes('</head>')) throw new Error('Missing web document head');
writeFileSync(
  file,
  html.replace(
    '</head>',
    `
    <link rel="manifest" href="/member-app/manifest.webmanifest">
    <link rel="apple-touch-icon" href="/member-app/icon-180.png">
    <meta name="theme-color" content="#10231d">
    <meta name="apple-mobile-web-app-capable" content="yes">
    <meta name="apple-mobile-web-app-title" content="GymOS">
    <script src="/member-app/install.js"></script>
  </head>`,
  ),
);
