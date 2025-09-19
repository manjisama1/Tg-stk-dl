// server.js
const { Bot } = require("grammy");
const fs = require("fs");
const path = require("path");
const axios = require("axios");
const ffmpeg = require("fluent-ffmpeg");
const express = require("express");

// ======== Config ========
const TG_BOT_TOKEN = process.env.TG_BOT_TOKEN;
const PORT = process.env.PORT || 3000;
const TMP_DIR = path.join(__dirname, "tmp");

if (!TG_BOT_TOKEN) {
    console.error("❌ Please set TG_BOT_TOKEN in environment variables.");
    process.exit(1);
}
if (!fs.existsSync(TMP_DIR)) fs.mkdirSync(TMP_DIR);

const bot = new Bot(TG_BOT_TOKEN);

// ======== Helpers ========
async function webmToWebpBuffer(webmBuffer) {
    return new Promise((resolve, reject) => {
        const inputPath = path.join(TMP_DIR, `in_${Date.now()}.webm`);
        const outputPath = path.join(TMP_DIR, `out_${Date.now()}.webp`);
        fs.writeFileSync(inputPath, webmBuffer);

        ffmpeg(inputPath)
            .outputOptions([
                "-vcodec libwebp",
                "-lossless 1",
                "-loop 0",
                "-an",
                "-vsync 0",
                "-preset default",
                "-compression_level 6",
                "-vf scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000,format=rgba,fps=15"
            ])
            .on("end", () => {
                try {
                    const buffer = fs.readFileSync(outputPath);
                    fs.unlinkSync(inputPath);
                    fs.unlinkSync(outputPath);
                    resolve(buffer);
                } catch (err) {
                    reject(err);
                }
            })
            .on("error", reject)
            .save(outputPath);
    });
}

function clearTmpDir() {
    try {
        for (const file of fs.readdirSync(TMP_DIR)) {
            fs.unlinkSync(path.join(TMP_DIR, file));
        }
    } catch (_) {}
}

// ======== Express App ========
const app = express();
app.use("/files", express.static(TMP_DIR));

app.get("/", (req, res) => res.send("✅ Telegram Sticker API is live"));

app.get("/getstickers", async (req, res) => {
    const link = req.query.url;
    if (!link) return res.status(400).json({ error: "Missing ?url param" });

    // Clear old files on every request
    clearTmpDir();

    res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        "Connection": "keep-alive",
    });

    try {
        const m = link.match(/addstickers\/([^/?#]+)/i);
        if (!m) throw new Error("Invalid Telegram sticker pack link");

        const packName = m[1];
        const set = await bot.api.getStickerSet(packName);
        if (!set?.stickers?.length) throw new Error("No stickers found");

        for (const s of set.stickers) {
            const fileMeta = await bot.api.getFile(s.file_id);
            const tgUrl = `https://api.telegram.org/file/bot${TG_BOT_TOKEN}/${fileMeta.file_path}`;

            const response = await axios.get(tgUrl, { responseType: "arraybuffer" });
            let buffer = Buffer.from(response.data);

            if (s.is_video || s.isVideo) buffer = await webmToWebpBuffer(buffer);

            const fileName = `${s.file_unique_id}.webp`;
            const filePath = path.join(TMP_DIR, fileName);
            fs.writeFileSync(filePath, buffer);

            res.write(`data: ${JSON.stringify({ url: `${req.protocol}://${req.get("host")}/files/${fileName}`, name: fileName })}\n\n`);
        }

        res.write("event: end\ndata: done\n\n");
        res.end();
    } catch (err) {
        console.error("❌ Error:", err.message);
        res.write(`event: error\ndata: ${JSON.stringify({ error: err.message })}\n\n`);
        res.end();
    }
});

// ======== Start Server ========
app.listen(PORT, () => {
    console.log(`🚀 API running on http://localhost:${PORT}`);
});
