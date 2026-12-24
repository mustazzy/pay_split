import net from "node:net";
import { randomUUID } from "node:crypto";

export interface CapturedMail {
  id: string;
  to: string;
  subject: string;
  text: string;
  html: string;
  receivedAt: string;
}

interface MailEnvelope {
  from: string;
  recipients: string[];
}

interface ParsedEntity {
  headers: Record<string, string>;
  body: string;
}

function splitHeaderBody(raw: string): { headerText: string; body: string } {
  const crlf = raw.indexOf("\r\n\r\n");
  if (crlf !== -1) {
    return { headerText: raw.slice(0, crlf), body: raw.slice(crlf + 4) };
  }
  const lf = raw.indexOf("\n\n");
  if (lf !== -1) {
    return { headerText: raw.slice(0, lf), body: raw.slice(lf + 2) };
  }
  return { headerText: raw, body: "" };
}

function parseHeaders(headerText: string): Record<string, string> {
  const headers: Record<string, string> = {};
  let currentName: string | null = null;
  for (const line of headerText.split(/\r?\n/)) {
    if (/^[ \t]/.test(line) && currentName) {
      headers[currentName] = `${headers[currentName]} ${line.trim()}`;
      continue;
    }
    const separator = line.indexOf(":");
    if (separator === -1) continue;
    currentName = line.slice(0, separator).trim().toLowerCase();
    headers[currentName] = line.slice(separator + 1).trim();
  }
  return headers;
}

function parseEntity(raw: string): ParsedEntity {
  const { headerText, body } = splitHeaderBody(raw);
  return { headers: parseHeaders(headerText), body };
}

function decodeEncodedWords(value: string): string {
  return value.replace(
    /=\?([^?]+)\?([bBqQ])\?([^?]*)\?=/g,
    (_match, charset: string, encoding: string, text: string) => {
      try {
        if (encoding.toUpperCase() === "B") {
          return Buffer.from(text, "base64").toString("utf8");
        }
        const decoded = decodeQuotedPrintable(text.replace(/_/g, " "));
        return decoded;
      } catch {
        return text;
      }
    },
  );
}

function decodeQuotedPrintable(input: string): string {
  const normalized = input.replace(/=\r?\n/g, "");
  const bytes: number[] = [];
  for (let i = 0; i < normalized.length; i += 1) {
    const char = normalized[i];
    if (
      char === "=" &&
      i + 2 < normalized.length &&
      /^[0-9A-Fa-f]{2}$/.test(normalized.slice(i + 1, i + 3))
    ) {
      bytes.push(Number.parseInt(normalized.slice(i + 1, i + 3), 16));
      i += 2;
      continue;
    }
    const code = normalized.charCodeAt(i);
    if (code < 128) {
      bytes.push(code);
    } else {
      for (const byte of Buffer.from(char, "utf8")) bytes.push(byte);
    }
  }
  return Buffer.from(bytes).toString("utf8");
}

function decodeBody(body: string, encoding: string | undefined): string {
  const normalized = (encoding ?? "7bit").trim().toLowerCase();
  if (normalized === "base64") {
    return Buffer.from(body.replace(/\s+/g, ""), "base64").toString("utf8");
  }
  if (normalized === "quoted-printable") {
    return decodeQuotedPrintable(body);
  }
  return body;
}

function extractBodyText(entity: ParsedEntity): { text: string; html: string } {
  const contentType = entity.headers["content-type"] ?? "text/plain";
  if (contentType.toLowerCase().startsWith("multipart/")) {
    const match = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType);
    const boundary = match?.[1] ?? match?.[2];
    if (boundary) {
      const delimiter = `--${boundary}`;
      const chunks = entity.body.split(delimiter);
      let text = "";
      let html = "";
      for (const chunk of chunks) {
        const trimmed = chunk.replace(/^\r?\n/, "");
        if (!trimmed.trim() || trimmed.startsWith("--")) continue;
        const part = parseEntity(trimmed.replace(/\r?\n$/, ""));
        const partType = (part.headers["content-type"] ?? "text/plain")
          .toLowerCase();
        if (partType.startsWith("multipart/")) {
          const nested = extractBodyText(part);
          if (!text && nested.text) text = nested.text;
          if (!html && nested.html) html = nested.html;
          continue;
        }
        const decoded = decodeBody(
          part.body,
          part.headers["content-transfer-encoding"],
        );
        if (partType.startsWith("text/plain") && !text) text = decoded;
        if (partType.startsWith("text/html") && !html) html = decoded;
      }
      if (text || html) return { text, html };
    }
  }
  const decoded = decodeBody(
    entity.body,
    entity.headers["content-transfer-encoding"],
  );
  if (contentType.toLowerCase().startsWith("text/html")) {
    return { text: "", html: decoded };
  }
  return { text: decoded, html: "" };
}

function parseMail(raw: string, envelope: MailEnvelope): CapturedMail {
  const entity = parseEntity(raw);
  const { text, html } = extractBodyText(entity);
  const headerTo = entity.headers.to
    ? decodeEncodedWords(entity.headers.to)
    : "";
  return {
    id: randomUUID(),
    to: headerTo || envelope.recipients.join(", ") || envelope.from,
    subject: decodeEncodedWords(entity.headers.subject ?? ""),
    text,
    html,
    receivedAt: new Date().toISOString(),
  };
}

export interface SmtpCapture {
  port: number;
  messages: CapturedMail[];
  close: () => Promise<void>;
}

function parseAddress(value: string): string {
  const match = value.match(/<([^>]+)>/);
  return (match?.[1] ?? value).trim();
}

export function startSmtpCapture(port: number): Promise<SmtpCapture> {
  const messages: CapturedMail[] = [];

  const server = net.createServer((socket) => {
    socket.setEncoding("utf8");
    let buffer = "";
    let inData = false;
    let dataLines: string[] = [];
    let authMode: "plain" | "login-user" | "login-pass" | null = null;
    const envelope: MailEnvelope = { from: "", recipients: [] };

    const write = (line: string) => {
      if (!socket.destroyed) socket.write(`${line}\r\n`);
    };

    function finishData() {
      const raw = dataLines.join("\r\n");
      try {
        messages.push(parseMail(raw, { ...envelope, recipients: [...envelope.recipients] }));
      } catch {
        // Ignore malformed mail so the test server never crashes.
      }
      dataLines = [];
      envelope.from = "";
      envelope.recipients = [];
    }

    function handleAuthLine(line: string) {
      if (authMode === "plain") {
        authMode = null;
        write("235 2.7.0 Authentication successful");
        return;
      }
      if (authMode === "login-user") {
        authMode = "login-pass";
        write("334 UGFzc3dvcmQ6");
        return;
      }
      if (authMode === "login-pass") {
        authMode = null;
        write("235 2.7.0 Authentication successful");
        return;
      }
      handleCommand(line);
    }

    function handleCommand(rawLine: string) {
      const line = rawLine.trim();
      if (!line) return;
      if (authMode) {
        handleAuthLine(line);
        return;
      }
      const upper = line.toUpperCase();
      if (upper.startsWith("EHLO")) {
        write("250-localhost");
        write("250-AUTH PLAIN LOGIN");
        write("250-8BITMIME");
        write("250 SIZE 10485760");
        return;
      }
      if (upper.startsWith("HELO")) {
        write("250 localhost");
        return;
      }
      if (upper.startsWith("MAIL FROM:")) {
        envelope.from = parseAddress(line.slice(10));
        write("250 2.1.0 OK");
        return;
      }
      if (upper.startsWith("RCPT TO:")) {
        envelope.recipients.push(parseAddress(line.slice(8)));
        write("250 2.1.5 OK");
        return;
      }
      if (upper === "DATA") {
        inData = true;
        dataLines = [];
        write("354 End data with <CR><LF>.<CR><LF>");
        return;
      }
      if (upper.startsWith("AUTH PLAIN")) {
        if (line.length > "AUTH PLAIN".length) {
          write("235 2.7.0 Authentication successful");
        } else {
          authMode = "plain";
          write("334 ");
        }
        return;
      }
      if (upper.startsWith("AUTH LOGIN")) {
        authMode = "login-user";
        write("334 VXNlcm5hbWU6");
        return;
      }
      if (upper === "RSET") {
        envelope.from = "";
        envelope.recipients = [];
        write("250 2.0.0 OK");
        return;
      }
      if (upper === "NOOP") {
        write("250 2.0.0 OK");
        return;
      }
      if (upper === "QUIT") {
        write("221 2.0.0 Bye");
        socket.end();
        return;
      }
      if (upper === "STARTTLS") {
        write("454 4.7.0 TLS not available");
        return;
      }
      write("250 OK");
    }

    socket.on("data", (chunk: string) => {
      buffer += chunk;
      let newline = buffer.indexOf("\r\n");
      while (newline !== -1) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 2);
        if (inData) {
          if (line === ".") {
            inData = false;
            finishData();
            write("250 2.0.0 OK queued");
          } else {
            dataLines.push(line.startsWith("..") ? line.slice(1) : line);
          }
        } else {
          handleCommand(line);
        }
        newline = buffer.indexOf("\r\n");
      }
    });

    socket.on("error", () => {
      // The client may close abruptly; nothing to do.
    });

    write("220 localhost ESMTP PaySplit E2E");
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      resolve({
        port,
        messages,
        close: () =>
          new Promise<void>((closeResolve) => {
            server.close(() => closeResolve());
          }),
      });
    });
  });
}
