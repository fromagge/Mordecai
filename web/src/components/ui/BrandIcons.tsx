export function JiraIcon({ size = 14, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" className={className} aria-hidden="true">
      <defs>
        <linearGradient id="jira-a" x1="0.98" y1="0.02" x2="0.42" y2="0.6">
          <stop offset="0.18" stopColor="#0052CC" />
          <stop offset="1" stopColor="#2684FF" />
        </linearGradient>
      </defs>
      <path
        fill="#2684FF"
        d={
          "M30.3 15.1 17.4 2.2 16.1.9 6.4 10.6l-4.7 4.5a1.2 1.2 0 0 0 0 1.7l8.9 " +
          "8.9 5.5 5.4 9.7-9.7.15-.15 4.35-4.35a1.2 1.2 0 0 0 0-1.8ZM16.1 20.4 " +
          "11.6 16l4.5-4.5 4.5 4.5Z"
        }
      />
      <path fill="url(#jira-a)" d="M16.1 11.5a7.6 7.6 0 0 1 0-10.6L6.4 10.6l5.3 5.3Z" />
      <path fill="#0065FF" d="m20.6 16-4.5 4.5a7.6 7.6 0 0 1 0 10.7l9.8-9.8Z" opacity="0.85" />
    </svg>
  );
}

export function SlackIcon({ size = 14, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 54 54" className={className} aria-hidden="true">
      <path
        fill="#36C5F0"
        d={
          "M19.7 3a5.3 5.3 0 1 0 0 10.6h5.3V8.3A5.3 5.3 0 0 0 19.7 3m0 " +
          "14.1H5.6a5.3 5.3 0 1 0 0 10.6h14.1a5.3 5.3 0 1 0 0-10.6"
        }
      />
      <path
        fill="#2EB67D"
        d={
          "M51 22.4a5.3 5.3 0 1 0-10.6 0v5.3h5.3a5.3 5.3 0 0 0 5.3-5.3m-14.1 " +
          "0V8.3a5.3 5.3 0 1 0-10.6 0v14.1a5.3 5.3 0 1 0 10.6 0"
        }
      />
      <path
        fill="#ECB22E"
        d={
          "M31.6 51a5.3 5.3 0 1 0 0-10.6h-5.3v5.3a5.3 5.3 0 0 0 5.3 " +
          "5.3m0-14.1h14.1a5.3 5.3 0 1 0 0-10.6H31.6a5.3 5.3 0 1 0 0 10.6"
        }
      />
      <path
        fill="#E01E5A"
        d={
          "M3 31.6a5.3 5.3 0 1 0 10.6 0v-5.3H8.3A5.3 5.3 0 0 0 3 31.6m14.1 " +
          "0v14.1a5.3 5.3 0 1 0 10.6 0V31.6a5.3 5.3 0 1 0-10.6 0"
        }
      />
    </svg>
  );
}

export function GitHubIcon({ size = 14, className }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      className={className}
      aria-hidden="true"
      fill="currentColor"
    >
      <path
        d={
          "M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 " +
          "0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-" +
          ".82-1.13-.28-.15-.68-.52-.01-.53.63-.01 " +
          "1.08.58 1.23.82.72 1.21 1.87.87 " +
          "2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 " +
          "0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 " +
          "2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 " +
          "2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 " +
          "3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 " +
          ".21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"
        }
      />
    </svg>
  );
}
