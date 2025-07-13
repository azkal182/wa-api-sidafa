import type { proto, WAGenericMediaMessage, WAMessage } from "baileys";
import { downloadMediaMessage } from "baileys";
import { serializePrisma, delay as delayMs, logger, emitEvent } from "@/utils";
import type { RequestHandler } from "express";
import type { Message } from "@prisma/client";
import { prisma } from "@/config/database";
import WhatsappService from "@/whatsapp/service";
import { updatePresence } from "./misc";
import { WAPresence } from "@/types";
import mime from "mime-types";
import axios from "axios";

import path from "path";

export const sendMediaFromUrl: RequestHandler = async (req, res) => {
	try {
		const { sessionId } = req.params;
		const { jid, type = "number", mediaType, caption, mediaUrl } = req.body;

		// Pastikan mediaUrl ada dalam body request
		if (!mediaUrl) {
			return res.status(400).json({ error: "mediaUrl is required" });
		}

		logger.debug(`[sendMediaFromUrl] Media URL: ${mediaUrl}`);

		// Memeriksa apakah type valid (bisa "number" atau "group")
		if (!["number", "group"].includes(type)) {
			return res.status(400).json({ error: "Invalid type. Must be 'number' or 'group'" });
		}

		// Unduh file dari URL
		const response = await axios.get(mediaUrl, { responseType: "arraybuffer" });
		const fileBuffer = response.data;
		const mimeType = response.headers["content-type"] || "application/octet-stream";

		// Mengambil nama file dari URL atau header 'Content-Disposition' jika tersedia
		let fileName = path.basename(mediaUrl); // Ambil nama file dari URL
		if (response.headers["content-disposition"]) {
			const disposition = response.headers["content-disposition"];
			const matches = /filename="([^"]+)"/.exec(disposition);
			if (matches && matches[1]) {
				fileName = matches[1]; // Jika nama file ditemukan di header, gunakan itu
			}
		}

		logger.debug(`[sendMediaFromUrl] File Name: ${fileName}`);

		// Membuat pesan media berdasarkan jenis media
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		let mediaMessage: any = {};
		switch (mediaType) {
			case "image":
				mediaMessage = { image: fileBuffer, caption, mimetype: mimeType };
				break;
			case "video":
				mediaMessage = { video: fileBuffer, caption, mimetype: mimeType };
				break;
			case "audio":
				mediaMessage = { audio: fileBuffer, ptt: false, mimetype: mimeType };
				break;
			case "document":
				mediaMessage = { document: fileBuffer, fileName, mimetype: mimeType };
				break;
			default:
				logger.warn(`[sendMediaFromUrl] Invalid mediaType: ${mediaType}`);
				return res.status(400).json({ error: "Invalid mediaType" });
		}

		logger.debug(`[sendMediaFromUrl] Sending media to: ${jid}, type: ${mediaType}`);

		const session = WhatsappService.getSession(sessionId)!;
		await updatePresence(session, WAPresence.Available, jid);
		const result = await session.sendMessage(jid, mediaMessage);

		logger.debug(
			`[sendMediaFromUrl] Message sent successfully: ${JSON.stringify(result, null, 2)}`,
		);
		res.status(200).json(result);
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
	} catch (e: any) {
		const message = "An error occurred during media send from URL";
		logger.error(e, message);
		res.status(500).json({ error: message, detail: e?.message });
	}
};

export const sendMediaFromBuffer: RequestHandler = async (req, res) => {
	try {
		const { sessionId } = req.params;
		const { jid, type = "number", mediaType, caption } = req.body;
		// eslint-disable-next-line @typescript-eslint/ban-ts-comment
		// @ts-ignore
		const file = req.file;

		logger.debug(`[sendMediaFromBuffer] sessionId: ${sessionId}`);
		logger.debug(`[sendMediaFromBuffer] body: ${JSON.stringify(req.body, null, 2)}`);

		if (!file) {
			logger.warn("[sendMediaFromBuffer] No file uploaded");
			return res.status(400).json({ error: "File is required" });
		}

		logger.debug(
			`[sendMediaFromBuffer] Uploaded file: ${file.originalname}, size: ${file.size}, mimetype: ${file.mimetype}`,
		);

		const session = WhatsappService.getSession(sessionId)!;
		const validJid = await WhatsappService.validJid(session, jid, type);
		if (!validJid) {
			logger.warn(`[sendMediaFromBuffer] Invalid JID: ${jid}`);
			return res.status(400).json({ error: "JID does not exist" });
		}

		const buffer = file.buffer;
		const mimeType =
			file.mimetype || mime.lookup(file.originalname) || "application/octet-stream";
		const fileName = file.originalname;

		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		let mediaMessage: any = {};
		switch (mediaType) {
			case "image":
				mediaMessage = { image: buffer, caption, mimetype: mimeType };
				break;
			case "video":
				mediaMessage = { video: buffer, caption, mimetype: mimeType };
				break;
			case "audio":
				mediaMessage = { audio: buffer, ptt: false, mimetype: mimeType };
				break;
			case "document":
				mediaMessage = { document: buffer, fileName, mimetype: mimeType };
				break;
			default:
				logger.warn(`[sendMediaFromBuffer] Invalid mediaType: ${mediaType}`);
				return res.status(400).json({ error: "Invalid mediaType" });
		}

		logger.debug(`[sendMediaFromBuffer] Sending media to: ${validJid}, type: ${mediaType}`);

		await updatePresence(session, WAPresence.Available, validJid);
		const result = await session.sendMessage(validJid, mediaMessage);

		logger.debug(
			`[sendMediaFromBuffer] Message sent successfully: ${JSON.stringify(result, null, 2)}`,
		);
		emitEvent("send.message", sessionId, { jid: validJid, result });

		res.status(200).json(result);
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
	} catch (e: any) {
		const message = "An error occured during media send from buffer";
		logger.error(e, message);
		res.status(500).json({ error: message, detail: e?.message });
	}
};

export const list: RequestHandler = async (req, res) => {
	try {
		const { sessionId } = req.params;
		const { cursor = undefined, limit = 25 } = req.query;
		const messages = (
			await prisma.message.findMany({
				cursor: cursor ? { pkId: Number(cursor) } : undefined,
				take: Number(limit),
				skip: cursor ? 1 : 0,
				where: { sessionId },
			})
		).map((m: Message) => serializePrisma(m));

		res.status(200).json({
			data: messages,
			cursor:
				messages.length !== 0 && messages.length === Number(limit)
					? messages[messages.length - 1].pkId
					: null,
		});
	} catch (e) {
		const message = "An error occured during message list";
		logger.error(e, message);
		res.status(500).json({ error: message });
	}
};

export const send: RequestHandler = async (req, res) => {
	try {
		const { jid, type = "number", message, options } = req.body;
		const sessionId = req.params.sessionId;
		const session = WhatsappService.getSession(sessionId)!;

		const validJid = await WhatsappService.validJid(session, jid, type);
		if (!validJid) return res.status(400).json({ error: "JID does not exists" });

		await updatePresence(session, WAPresence.Available, validJid);
		const result = await session.sendMessage(validJid, message, options);
		emitEvent("send.message", sessionId, { jid: validJid, result });
		res.status(200).json(result);
	} catch (e) {
		const message = "An error occured during message send";
		logger.error(e, message);
		emitEvent(
			"send.message",
			req.params.sessionId,
			undefined,
			"error",
			message + ": " + e.message,
		);
		res.status(500).json({ error: message });
	}
};

export const sendBulk: RequestHandler = async (req, res) => {
	const { sessionId } = req.params;
	const session = WhatsappService.getSession(sessionId)!;
	const results: { index: number; result: proto.WebMessageInfo | undefined }[] = [];
	const errors: { index: number; error: string }[] = [];

	for (const [
		index,
		{ jid, type = "number", delay = 1000, message, options },
	] of req.body.entries()) {
		try {
			const exists = await WhatsappService.jidExists(session, jid, type);
			if (!exists) {
				errors.push({ index, error: "JID does not exists" });
				continue;
			}

			if (index > 0) await delayMs(delay);

			await updatePresence(session, WAPresence.Available, jid);
			const result = await session.sendMessage(jid, message, options);
			results.push({ index, result });
			emitEvent("send.message", sessionId, { jid, result });
		} catch (e) {
			const message = "An error occured during message send";
			logger.error(e, message);
			errors.push({ index, error: message });
			emitEvent("send.message", sessionId, undefined, "error", message + ": " + e.message);
		}
	}

	res.status(req.body.length !== 0 && errors.length === req.body.length ? 500 : 200).json({
		results,
		errors,
	});
};

export const download: RequestHandler = async (req, res) => {
	try {
		const session = WhatsappService.getSession(req.params.sessionId)!;
		const message = req.body as WAMessage;
		const type = Object.keys(message.message!)[0] as keyof proto.IMessage;
		const content = message.message![type] as WAGenericMediaMessage;
		const buffer = await downloadMediaMessage(
			message,
			"buffer",
			{},
			{ logger, reuploadRequest: session.updateMediaMessage },
		);

		res.setHeader("Content-Type", content.mimetype!);
		res.write(buffer);
		res.end();
	} catch (e) {
		const message = "An error occured during message media download";
		logger.error(e, message);
		res.status(500).json({ error: message });
	}
};

// TODO: Added validation for message objects in the delete message and delete message only me functions.
export const deleteMessage: RequestHandler = async (req, res) => {
	try {
		const { sessionId } = req.params;
		/**
		 * @type {string} jid
		 * @type {string} type
		 * @type {object} message
		 *
		 * @example {
		 * 	"jid": "120363xxx8@g.us",
		 * 	"type": "group",
		 * 	"message": {
		 * 		"remoteJid": "120363xxx8@g.us",
		 * 		"fromMe": false,
		 * 		"id": "3EB0829036xxxxx"
		 * 	}
		 * }
		 * @returns {object} result
		 */
		const { jid, type = "number", message } = req.body;
		const session = WhatsappService.getSession(sessionId)!;

		const exists = await WhatsappService.jidExists(session, jid, type);
		if (!exists) return res.status(400).json({ error: "JID does not exists" });

		const result = await session.sendMessage(jid, { delete: message });

		res.status(200).json(result);
	} catch (e) {
		const message = "An error occured during message delete";
		logger.error(e, message);
		res.status(500).json({ error: message });
	}
};

export const deleteMessageForMe: RequestHandler = async (req, res) => {
	try {
		const { sessionId } = req.params;
		/**
		 * @type {string} jid
		 * @type {string} type
		 * @type {object} message
		 *
		 * @example {
		 * 	"jid": "120363xxx8@g.us",
		 * 	"type": "group",
		 * 	"message": {
		 * 		"id": "ATWYHDNNWU81732J",
		 * 		"fromMe": false,
		 * 		"timestamp": "1654823909"
		 * 	}
		 * }
		 * @returns {object} result
		 */
		const { jid, type = "number", message } = req.body;
		const session = WhatsappService.getSession(sessionId)!;

		const exists = await WhatsappService.jidExists(session, jid, type);
		if (!exists) return res.status(400).json({ error: "JID does not exists" });
		// eslint-disable-next-line @typescript-eslint/ban-ts-comment
		// @ts-ignore
		const result = await session.chatModify({ clear: { messages: [message] } }, jid);

		res.status(200).json(result);
	} catch (e) {
		const message = "An error occured during message delete";
		logger.error(e, message);
		res.status(500).json({ error: message });
	}
};
