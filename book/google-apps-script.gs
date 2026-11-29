/**
 * google-apps-script.gs
 * Paste into a Google Sheet owned by elena.rawsketch@gmail.com:
 *   sign in as elena.rawsketch@gmail.com → https://docs.google.com/spreadsheets → Blank spreadsheet
 *   → Extensions → Apps Script → replace Code.gs with this file.
 * Requests land in that sheet (tab "Заявки"), in the Telegram bot made for this account,
 * and in the elena.rawsketch@gmail.com inbox.
 *
 * On every consultation request from the website it:
 *   1. adds a row to the "Заявки" sheet,
 *   2. sends the request to Telegram (your bot → your chat),
 *   3. sends a WhatsApp message to WHATSAPP_PHONE via CallMeBot (optional),
 *   4. sends a backup email to NOTIFY_EMAIL.
 *
 * Script Properties (Project Settings → Script Properties):
 *   TELEGRAM_BOT_TOKEN — token from @BotFather, e.g. 123456789:AAE...  (keep it secret, never put it in the site code)
 *   TELEGRAM_CHAT_ID   — who receives the requests; several ids separated by commas.
 *                        Write any message to your bot, then run telegramFindChatId() once (see below).
 *   CALLMEBOT_APIKEY   — optional, for WhatsApp; CallMeBot sends it to the phone below
 *   WHATSAPP_PHONE     — optional, overrides the default number below
 */

const SHEET_NAME = "Заявки";
const HEADERS = ["Дата заявки", "Ім'я", "Email", "Телефон", "Послуга", "Бажаний час", "Повідомлення", "Мова", "Сторінка"];
const DEFAULT_WHATSAPP_PHONE = "+420728345904";
const NOTIFY_EMAIL = "elena.rawsketch@gmail.com";

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    const p = (e && e.parameter) || {};

    if (p.website) return json({ ok: true }); // bot trap
    if (!p.name || !p.email) {
      return json({ ok: false, error: "Name or email missing" });
    }

    getSheet().appendRow([
      new Date(),
      clean(p.name),
      clean(p.email),
      clean(p.phone),
      clean(p.service),
      clean(p.date).replace("T", " "),
      clean(p.message),
      clean(p.lang),
      clean(p.page),
    ]);

    const text = buildMessage(p);
    sendTelegram(text);
    sendWhatsApp(text);
    sendEmail(p, text);

    return json({ ok: true });
  } catch (err) {
    console.error(err);
    return json({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

// Opening the /exec URL in a browser shows this, so you can check the deployment is live
function doGet() {
  return json({ ok: true, service: "consultation form" });
}

function getSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAME);
    sheet.appendRow(HEADERS);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, HEADERS.length).setFontWeight("bold");
  }
  return sheet;
}

function buildMessage(p) {
  return [
    "🔔 Нова заявка на консультацію!",
    "👤 " + clean(p.name),
    "📧 " + clean(p.email),
    p.phone ? "📞 " + clean(p.phone) : "",
    p.service ? "🧩 " + clean(p.service) : "",
    p.date ? "🗓 Бажаний час: " + clean(p.date).replace("T", " ") : "",
    p.message ? "💬 " + clean(p.message).slice(0, 300) : "",
  ].filter(Boolean).join("\n");
}

function sendTelegram(text) {
  const props = PropertiesService.getScriptProperties();
  const token = props.getProperty("TELEGRAM_BOT_TOKEN");
  const chats = (props.getProperty("TELEGRAM_CHAT_ID") || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!token || !chats.length) {
    console.warn("Telegram is not set up: add TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID in Script Properties");
    return;
  }

  // A Telegram failure must not lose the row in the sheet
  chats.forEach((chatId) => {
    try {
      const res = UrlFetchApp.fetch("https://api.telegram.org/bot" + token + "/sendMessage", {
        method: "post",
        contentType: "application/json",
        payload: JSON.stringify({ chat_id: chatId, text: text, disable_web_page_preview: true }),
        muteHttpExceptions: true,
      });
      if (res.getResponseCode() !== 200) console.error("Telegram " + res.getResponseCode() + ": " + res.getContentText());
    } catch (err) {
      console.error("Telegram error: " + err);
    }
  });
}

// Run once from the editor AFTER you wrote any message to your bot in Telegram.
// It prints the chat ids that wrote to the bot: copy yours into TELEGRAM_CHAT_ID.
function telegramFindChatId() {
  const token = PropertiesService.getScriptProperties().getProperty("TELEGRAM_BOT_TOKEN");
  if (!token) throw new Error("Add TELEGRAM_BOT_TOKEN in Script Properties first");
  const res = UrlFetchApp.fetch("https://api.telegram.org/bot" + token + "/getUpdates", { muteHttpExceptions: true });
  const data = JSON.parse(res.getContentText());
  if (!data.ok) throw new Error(res.getContentText());
  const seen = {};
  data.result.forEach((u) => {
    const m = u.message || u.channel_post || u.my_chat_member;
    if (m && m.chat && !seen[m.chat.id]) {
      seen[m.chat.id] = true;
      console.log("chat id: " + m.chat.id + "  (" + (m.chat.title || [m.chat.first_name, m.chat.last_name].filter(Boolean).join(" ") || m.chat.username || m.chat.type) + ")");
    }
  });
  if (!Object.keys(seen).length) console.log("No messages yet: open your bot in Telegram, press Start / write anything, then run this again.");
}

function sendWhatsApp(text) {
  const props = PropertiesService.getScriptProperties();
  const phone = props.getProperty("WHATSAPP_PHONE") || DEFAULT_WHATSAPP_PHONE;
  const apikey = props.getProperty("CALLMEBOT_APIKEY");
  if (!apikey) {
    console.warn("WhatsApp is not set up: add CALLMEBOT_APIKEY in Script Properties");
    return;
  }

  const url =
    "https://api.callmebot.com/whatsapp.php" +
    "?phone=" + encodeURIComponent(phone) +
    "&text=" + encodeURIComponent(text) +
    "&apikey=" + encodeURIComponent(apikey);

  // A WhatsApp failure must not lose the row in the sheet
  try {
    const res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
    if (res.getResponseCode() !== 200) console.error("CallMeBot " + res.getResponseCode() + ": " + res.getContentText());
  } catch (err) {
    console.error("WhatsApp error: " + err);
  }
}

function sendEmail(p, text) {
  try {
    MailApp.sendEmail({
      to: NOTIFY_EMAIL,
      replyTo: clean(p.email),
      subject: "Нова заявка на консультацію: " + clean(p.name),
      body: text + "\n\n" + SpreadsheetApp.getActiveSpreadsheet().getUrl(),
    });
  } catch (err) {
    console.error("Email error: " + err);
  }
}

// Guards against formulas in cells (=, +, -, @) and overly long values
function clean(value) {
  let s = String(value || "").trim().slice(0, 2000);
  if (/^[=+\-@]/.test(s)) s = "'" + s;
  return s;
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

// Run once from the editor: grants permissions, then checks the sheet, Telegram, WhatsApp and email
function testSubmission() {
  doPost({ parameter: { name: "Тест", email: "test@example.com", phone: "+420000000000", service: "Interior Visualization", date: "2026-12-01T10:00", message: "Перевірка", lang: "uk" } });
}
