/**
 * SPDX-FileCopyrightText: 2019 Nextcloud GmbH and Nextcloud contributors
 * SPDX-FileCopyrightText: 2023 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { getCSPNonce } from '@nextcloud/auth'
import { t } from '@nextcloud/l10n'
import { generateFilePath } from '@nextcloud/router'
import { createApp, reactive } from 'vue'
import RecordingApp from './RecordingApp.vue'
import { createTalkRouter } from './router/router.ts'
import store from './store/index.js'
import pinia from './stores/pinia.ts'
import { useTokenStore } from './stores/token.ts'
import { NextcloudGlobalsVuePlugin } from './utils/NextcloudGlobalsVuePlugin.js'
import {
	callParticipantCollection,
	signalingGetSettingsForRecording,
	signalingJoinCallForRecording,
	signalingKill,
} from './utils/webrtc/index.js'

import '@nextcloud/dialogs/style.css'
// Leaflet icon patch
import 'leaflet/dist/leaflet.css'
import 'leaflet-defaulticon-compatibility/dist/leaflet-defaulticon-compatibility.webpack.css' // Re-uses images from ~leaflet package
import 'leaflet-defaulticon-compatibility'

// CSP config for webpack dynamic chunk loading
__webpack_nonce__ = getCSPNonce()

// Correct the root of the app for chunk loading
// OC.linkTo matches the apps folders
// OC.generateUrl ensure the index.php (or not)
// We do not want the index.php since we're loading files
__webpack_public_path__ = generateFilePath('spreed', '', 'js/')

window.store = store

if (!window.OCA.Talk) {
	window.OCA.Talk = reactive({})
}

const router = createTalkRouter()
const tokenStore = useTokenStore(pinia)

const AUDIO_ACTIVITY_INTERVAL = 250
const AUDIO_ACTIVITY_THRESHOLD = 0.02
const AUDIO_ACTIVITY_END_GRACE = 0.75

let speakerTimeline = null
let unsubscribeSpeakerTimeline = null
let speakerTimelineAudioContext = null

/**
 * @param {object} callParticipantModel participant model
 * @return {string|null} stable key for the participant
 */
function getSpeakerKey(callParticipantModel) {
	return callParticipantModel.attributes.nextcloudSessionId || callParticipantModel.attributes.peerId
}

/**
 * Finds the display name for a participant in the recording call.
 *
 * @param {number|string|undefined|null} attendeeId attendee ID
 * @param {string|undefined|null} fallbackDisplayName display name from signaling
 * @return {string} display name
 */
function findParticipantDisplayName(attendeeId, fallbackDisplayName) {
	if (fallbackDisplayName) {
		return fallbackDisplayName
	}

	if (attendeeId === undefined || attendeeId === null) {
		return t('spreed', 'Unknown speaker')
	}

	const participants = store.getters.participantsList(tokenStore.token)
	return participants.find((participant) => participant.attendeeId === Number(attendeeId))?.displayName ?? t('spreed', 'Unknown speaker')
}

/**
 * @param {object} callParticipantModel participant model
 * @return {object|null} participant snapshot
 */
function findRecordingParticipant(callParticipantModel) {
	const participants = window.signalingSettings?.participants ?? []
	const nextcloudSessionId = callParticipantModel.attributes.nextcloudSessionId
	const peerId = callParticipantModel.attributes.peerId
	return participants.find((participant) => participant.sessionId === nextcloudSessionId)
		?? participants.find((participant) => participant.sessionId === peerId)
		?? null
}

/**
 * @param {object} callParticipantModel participant model
 * @return {object} identity metadata
 */
function getSpeakerIdentity(callParticipantModel) {
	const participant = findRecordingParticipant(callParticipantModel)
	return {
		attendeeId: participant?.attendeeId,
		actorType: participant?.actorType,
		actorId: participant?.actorId,
		displayName: participant?.displayName ?? callParticipantModel.attributes.name,
	}
}

/**
 * Creates a speaker timeline segment and resolves the name as late as possible.
 *
 * @param {object} activeSpeaker active speaker metadata
 * @param {number} end segment end time
 * @return {object} speaker timeline segment
 */
function getSpeakerTimelineSegment(activeSpeaker, end) {
	return {
		start: activeSpeaker.start,
		end,
		attendeeId: activeSpeaker.attendeeId === undefined ? undefined : Number(activeSpeaker.attendeeId),
		peerId: activeSpeaker.peerId,
		nextcloudSessionId: activeSpeaker.nextcloudSessionId,
		displayName: findParticipantDisplayName(activeSpeaker.attendeeId, activeSpeaker.displayName),
	}
}

/**
 * @param {object} activeSpeaker active speaker metadata
 * @param {number} end segment end time
 * @return {object} speaker activity segment
 */
function getSpeakerActivitySegment(activeSpeaker, end) {
	return {
		start: activeSpeaker.start,
		end,
		attendeeId: activeSpeaker.attendeeId === undefined ? undefined : Number(activeSpeaker.attendeeId),
		actorType: activeSpeaker.actorType,
		actorId: activeSpeaker.actorId,
		peerId: activeSpeaker.peerId,
		nextcloudSessionId: activeSpeaker.nextcloudSessionId,
		displayName: findParticipantDisplayName(activeSpeaker.attendeeId, activeSpeaker.displayName),
		source: activeSpeaker.source,
		score: activeSpeaker.score,
	}
}

/**
 * @param {string} key speaker key
 * @param {number} end segment end time
 */
function closeSpeakerSegment(key, end) {
	const activeSpeaker = speakerTimeline?.active[key]
	if (!activeSpeaker) {
		return
	}

	speakerTimeline.segments.push(getSpeakerTimelineSegment(activeSpeaker, end))
	delete speakerTimeline.active[key]
}

/**
 * @param {string} key speaker key
 * @param {number} end segment end time
 */
function closeSpeakerActivitySegment(key, end) {
	const activeSpeaker = speakerTimeline?.activeAudio[key]
	if (!activeSpeaker) {
		return
	}

	speakerTimeline.activitySegments.push(getSpeakerActivitySegment(activeSpeaker, end))
	delete speakerTimeline.activeAudio[key]
}

/**
 * @param {object} callParticipantModel participant model
 */
function updateSpeakerName(callParticipantModel) {
	const key = getSpeakerKey(callParticipantModel)
	if (!key || !speakerTimeline?.active[key]) {
		return
	}

	speakerTimeline.active[key].displayName = callParticipantModel.attributes.name
	speakerTimeline.active[key].nextcloudSessionId = callParticipantModel.attributes.nextcloudSessionId
}

/**
 * @param {object} callParticipantModel participant model
 * @param {boolean} speaking whether the participant is speaking
 */
function handleParticipantSpeaking(callParticipantModel, speaking) {
	if (!speakerTimeline) {
		return
	}

	const key = getSpeakerKey(callParticipantModel)
	if (!key) {
		return
	}

	const now = Date.now() / 1000 - speakerTimeline.startedAt
	if (speaking) {
		const identity = getSpeakerIdentity(callParticipantModel)
		speakerTimeline.active[key] = {
			start: now,
			peerId: callParticipantModel.attributes.peerId,
			nextcloudSessionId: callParticipantModel.attributes.nextcloudSessionId,
			attendeeId: identity.attendeeId,
			actorType: identity.actorType,
			actorId: identity.actorId,
			displayName: identity.displayName,
		}
		return
	}

	updateSpeakerName(callParticipantModel)
	closeSpeakerSegment(key, now)
}

/**
 * @param {object} callParticipantModel participant model
 * @param {MediaStream|null} stream participant media stream
 */
function handleParticipantStream(callParticipantModel, stream) {
	if (!speakerTimeline) {
		return
	}

	const key = getSpeakerKey(callParticipantModel)
	if (!key) {
		return
	}

	speakerTimeline.audioAnalyzers[key]?.stop()
	delete speakerTimeline.audioAnalyzers[key]
	closeSpeakerActivitySegment(key, Date.now() / 1000 - speakerTimeline.startedAt)

	if (!stream || !stream.getAudioTracks().some((track) => track.enabled)) {
		return
	}

	if (!speakerTimelineAudioContext) {
		const AudioContext = window.AudioContext || window.webkitAudioContext
		if (!AudioContext) {
			return
		}
		speakerTimelineAudioContext = new AudioContext()
	}

	const source = speakerTimelineAudioContext.createMediaStreamSource(stream)
	const analyser = speakerTimelineAudioContext.createAnalyser()
	analyser.fftSize = 512
	source.connect(analyser)

	const samples = new Uint8Array(analyser.fftSize)
	const identity = getSpeakerIdentity(callParticipantModel)
	let lastActive = null

	const timer = window.setInterval(() => {
		if (!speakerTimeline) {
			window.clearInterval(timer)
			source.disconnect()
			return
		}

		analyser.getByteTimeDomainData(samples)
		let sumSquares = 0
		for (const sample of samples) {
			const value = (sample - 128) / 128
			sumSquares += value * value
		}
		const rms = Math.sqrt(sumSquares / samples.length)
		const now = Date.now() / 1000 - speakerTimeline.startedAt

		if (rms >= AUDIO_ACTIVITY_THRESHOLD) {
			lastActive = now
			if (!speakerTimeline.activeAudio[key]) {
				speakerTimeline.activeAudio[key] = {
					start: now,
					peerId: callParticipantModel.attributes.peerId,
					nextcloudSessionId: callParticipantModel.attributes.nextcloudSessionId,
					attendeeId: identity.attendeeId,
					actorType: identity.actorType,
					actorId: identity.actorId,
					displayName: identity.displayName,
					source: 'audio-rms',
					score: rms,
				}
			} else {
				speakerTimeline.activeAudio[key].score = Math.max(speakerTimeline.activeAudio[key].score, rms)
			}
		} else if (lastActive !== null && now - lastActive >= AUDIO_ACTIVITY_END_GRACE) {
			closeSpeakerActivitySegment(key, lastActive)
			lastActive = null
		}
	}, AUDIO_ACTIVITY_INTERVAL)

	speakerTimeline.audioAnalyzers[key] = {
		stop() {
			window.clearInterval(timer)
			source.disconnect()
		},
	}
}

/**
 * @param {object} callParticipantModel participant model
 */
function subscribeParticipantModel(callParticipantModel) {
	const handleSpeaking = (speaking) => handleParticipantSpeaking(callParticipantModel, speaking)
	const handleName = () => updateSpeakerName(callParticipantModel)
	const handleStream = (stream) => handleParticipantStream(callParticipantModel, stream)

	callParticipantModel.on('change:speaking', handleSpeaking)
	callParticipantModel.on('change:name', handleName)
	callParticipantModel.on('change:stream', handleStream)

	speakerTimeline.unsubscribe.push(() => {
		callParticipantModel.off('change:speaking', handleSpeaking)
		callParticipantModel.off('change:name', handleName)
		callParticipantModel.off('change:stream', handleStream)
	})

	if (callParticipantModel.attributes.speaking) {
		handleParticipantSpeaking(callParticipantModel, true)
	}
	if (callParticipantModel.attributes.stream) {
		handleParticipantStream(callParticipantModel, callParticipantModel.attributes.stream)
	}
}

/**
 * Starts collecting speaker activity metadata for the recording.
 */
function startSpeakerTimeline() {
	if (unsubscribeSpeakerTimeline) {
		unsubscribeSpeakerTimeline()
	}

	speakerTimeline = {
		version: 2,
		startedAt: Date.now() / 1000,
		participants: window.signalingSettings?.participants ?? [],
		segments: [],
		activitySegments: [],
		active: {},
		activeAudio: {},
		audioAnalyzers: {},
		unsubscribe: [],
	}

	callParticipantCollection.callParticipantModels.forEach(subscribeParticipantModel)

	const handleAddParticipant = (callParticipantModel) => subscribeParticipantModel(callParticipantModel)
	const handleRemoveParticipant = (callParticipantModel) => {
		const key = getSpeakerKey(callParticipantModel)
		if (key) {
			closeSpeakerSegment(key, Date.now() / 1000 - speakerTimeline.startedAt)
		}
	}
	callParticipantCollection.on('add', handleAddParticipant)
	callParticipantCollection.on('remove', handleRemoveParticipant)

	unsubscribeSpeakerTimeline = () => {
		callParticipantCollection.off('add', handleAddParticipant)
		callParticipantCollection.off('remove', handleRemoveParticipant)
		speakerTimeline?.unsubscribe.forEach((unsubscribe) => unsubscribe())
	}
}

/**
 * Stops collecting speaker activity metadata and returns the timeline.
 *
 * @return {object|null} speaker timeline
 */
function stopSpeakerTimeline() {
	if (!speakerTimeline) {
		return null
	}

	const now = Date.now() / 1000 - speakerTimeline.startedAt
	Object.values(speakerTimeline.active).forEach((activeSpeaker) => {
		speakerTimeline.segments.push(getSpeakerTimelineSegment(activeSpeaker, now))
	})
	Object.values(speakerTimeline.activeAudio).forEach((activeSpeaker) => {
		speakerTimeline.activitySegments.push(getSpeakerActivitySegment(activeSpeaker, now))
	})
	Object.values(speakerTimeline.audioAnalyzers).forEach((audioAnalyzer) => audioAnalyzer.stop())

	if (unsubscribeSpeakerTimeline) {
		unsubscribeSpeakerTimeline()
		unsubscribeSpeakerTimeline = null
	}

	const timeline = {
		version: speakerTimeline.version,
		startedAt: speakerTimeline.startedAt,
		participants: speakerTimeline.participants,
		segments: speakerTimeline.segments,
		activitySegments: speakerTimeline.activitySegments,
	}
	speakerTimeline = null
	if (speakerTimelineAudioContext) {
		speakerTimelineAudioContext.close()
		speakerTimelineAudioContext = null
	}
	return timeline
}

const instance = createApp(RecordingApp)
	.use(pinia)
	.use(store)
	.use(router)
	.use(NextcloudGlobalsVuePlugin)
	.mount('#content')

// make the instance available to global components that might run on the same page
OCA.Talk.instance = instance

// Expose functions to be called by the recording server
OCA.Talk.signalingGetSettingsForRecording = signalingGetSettingsForRecording
OCA.Talk.signalingJoinCallForRecording = signalingJoinCallForRecording
OCA.Talk.signalingKill = signalingKill
OCA.Talk.startSpeakerTimeline = startSpeakerTimeline
OCA.Talk.stopSpeakerTimeline = stopSpeakerTimeline

export default instance
