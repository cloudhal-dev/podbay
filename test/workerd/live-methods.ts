/**
 * The methods of the mailbox object, as the tests of the signal know them (ADR-0013): which
 * only read, which are the connection itself, and for every other what a call of it that
 * changed a row is about. `live-signal.test.ts` holds these lists against the object: a method
 * that is in none of them fails it, so a list changes on purpose and never to match.
 */
import type { LiveKind } from "../../modules/mail/shared/live.ts";

/** The methods that only read. Each is called below and must change no row. */
export const READS = [
	"allKeys",
	"arrivalOf",
	"batchToEmpty",
	// What it keeps in the bucket (ADR-0047), added up from its rows.
	"bucketBytes",
	"completeAddress",
	"countEmails",
	"countSearchResults",
	"countThreadedEmails",
	"countToEmpty",
	"draftFile",
	"exportFor",
	"exportsOf",
	"figures",
	"findThreadBySubject",
	"findThreadOfReferences",
	"getAttachment",
	"getAutoReply",
	"getEmail",
	"getEmails",
	"getFolders",
	"getImageSenders",
	"getLabels",
	"getRules",
	"getThreadEmails",
	"getThreadedEmails",
	"getTrustedSenders",
	"holdsFiles",
	"messageKeys",
	"originalOf",
	"provenSender",
	// How full the mailbox is (ADR-0027): its size, read, and what it remembers, in memory.
	"room",
	"rowsLeft",
	"searchEmails",
	"searchIndexing",
	// The conversation a message is in, by the message's id (ADR-0049).
	"threadOf",
	"waitingArrivals",
];
/** The connection itself: taking one, ending one. They change no row either. */
export const HANDLERS = ["closeLive", "fetch", "webSocketClose", "webSocketMessage"];
/** Every other method writes, and this is what a call of it that changed a row is about. */
export const WRITES: Record<string, LiveKind[]> = {
	// Mail
	createEmail: ["mail"],
	// Deleting for good writes nothing but DELETE in its call (ADR-0040, decision 2): the counter
	// moves in the call after it, `mailChanged`, which moves it itself.
	deleteEmail: [],
	emptyBatch: [],
	mailChanged: [],
	filesStored: ["mail"],
	labelConversation: ["mail"],
	markStored: ["mail"],
	markThreadRead: ["mail"],
	moveEmail: ["mail"],
	removeFile: ["mail"],
	runDeed: ["mail"],
	saveDraft: ["mail"],
	undoDeed: ["mail"],
	updateEmail: ["mail"],
	// Outgoing mail (ADR-0016): taken, taken back, given a new time, and the alarm that lets
	// it leave. `delivery` is for mail that arrives, never for mail that goes.
	alarm: ["mail"],
	reschedule: ["mail"],
	submit: ["mail"],
	unsend: ["mail"],
	// Snooze and mute (ADR-0010): a conversation out of the Inbox until a time, a mark on it.
	// Mail that comes back is new mail: the alarm moves `delivery` itself when it wakes some.
	mute: ["mail"],
	snooze: ["mail"],
	unmute: ["mail"],
	unsnooze: ["mail"],
	// Reporting phishing (ADR-0034, decision 9): a mark every member sees, and a move to Spam.
	clearPhishing: ["mail"],
	reportPhishing: ["mail"],
	// Mail, when lines were ticked; nothing, when a filter was only counted
	bulk: ["mail"],
	// Arrival
	fileArrival: ["delivery", "mail"],
	// Labels
	createLabel: ["labels"],
	updateLabel: ["labels"],
	deleteLabel: ["labels", "mail"],
	// Settings: the method moves its own counter
	settingsSaved: [],
	// The rules of a mailbox (ADR-0008) are settings of it
	blockSender: ["settings"],
	setAutoReply: ["settings"],
	setRules: ["settings"],
	unblockSender: ["settings"],
	// The addresses whose remote images are shown (ADR-0021): a setting, and what a message says
	addImageSender: ["settings", "mail"],
	removeImageSender: ["settings", "mail"],
	// Trusted senders (ADR-0035): a setting, for mail that arrives later
	addTrustedSender: ["settings"],
	removeTrustedSender: ["settings"],
	// Rows no read of mail shows
	arrived: [],
	beginArrival: [],
	claimArrival: [],
	declareFile: [],
	dropArrival: [],
	forgetAddress: [],
	forgetAddresses: [],
	// Which mailbox the object is (ADR-0029), said by the Worker
	identify: [],
	// The index those sizes are read from (ADR-0047), made once
	indexSizes: [],
	purge: [],
	// An export (ADR-0032): its person's alone, and no mail
	askExport: [],
	deleteExport: [],
	recheckExports: [],
};

/**
 * A call of each read, with the arguments that find what `live-signal.test.ts` seeds: each must
 * find it and change no row.
 */
export const READ_CALLS: Record<string, unknown[]> = {
	allKeys: [],
	arrivalOf: ["seed-arrival"],
	batchToEmpty: ["trash", new Date().toISOString()],
	bucketBytes: [],
	completeAddress: ["a"],
	countEmails: [{ folder: "inbox" }],
	countSearchResults: [{ query: "seed" }],
	countThreadedEmails: ["inbox"],
	countToEmpty: ["trash", new Date().toISOString(), { subject: "Seed" }],
	draftFile: ["seed-draft", "seed-file"],
	exportFor: ["exp_00000000000000000000000000000000", "nobody"],
	exportsOf: ["nobody"],
	figures: [],
	findThreadBySubject: ["Seed"],
	findThreadOfReferences: [["<seed@sender.test>"], "Seed"],
	getAttachment: ["seed-file"],
	getAutoReply: [],
	getEmail: ["seed-1"],
	getEmails: [{ folder: "inbox" }],
	getFolders: [],
	getImageSenders: [],
	getLabels: [],
	getRules: [],
	getTrustedSenders: [],
	provenSender: ["seed-1"],
	getThreadEmails: ["seed-thread"],
	getThreadedEmails: [{ folder: "inbox" }],
	holdsFiles: ["seed-draft"],
	messageKeys: ["seed-1"],
	originalOf: ["seed-1"],
	room: [],
	rowsLeft: [],
	searchEmails: [{ query: "seed" }],
	searchIndexing: [],
	threadOf: ["seed-1"],
	waitingArrivals: [],
};
