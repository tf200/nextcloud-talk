/**
 * SPDX-FileCopyrightText: 2023 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import axios from '@nextcloud/axios'
import { generateOcsUrl, generateUrl } from '@nextcloud/router'

/**
 * Get welcome message from the recording server
 *
 * @param {number} serverId the index in the list of configured recording
 *        servers
 */
async function getWelcomeMessage(serverId) {
	return axios.get(generateOcsUrl('apps/spreed/api/v1/recording/welcome/{serverId}', { serverId }))
}

/**
 * Start call recording
 *
 * @param {string} token conversation token
 * @param {number} callRecording the type of the recording being started (@see constants CALL.RECORDING.*)
 */
async function startCallRecording(token, callRecording) {
	await axios.post(
		generateOcsUrl('apps/spreed/api/v1/recording/{token}', { token }),
		{
			status: callRecording,
		},
	)
}

/**
 * Stop call recording
 *
 * @param {string} token conversation token
 */
async function stopCallRecording(token) {
	await axios.delete(generateOcsUrl('apps/spreed/api/v1/recording/{token}', { token }))
}

/**
 * Check whether the current user can access a project linked to this conversation.
 *
 * @param {string} token conversation token
 * @return {Promise<boolean>}
 */
async function canAccessProjectConversation(token) {
	if (!token) {
		return false
	}

	try {
		await axios.get(generateUrl('/apps/projectcreatoraio/api/v1/projects/talk/{token}', { token }))
		return true
	} catch (exception) {
		return false
	}
}

/**
 * Get editable transcript or summary content
 *
 * @param {string} token conversation token
 * @param {number} fileId file ID
 */
async function getRecordingFileContent(token, fileId) {
	return axios.get(generateOcsUrl('apps/spreed/api/v1/recording/{token}/file/{fileId}/content', { token, fileId }))
}

/**
 * Share edited transcript or summary content to the chat
 *
 * @param {string} token conversation token
 * @param {number} fileId original file ID
 * @param {number} timestamp notification timestamp
 * @param {string} content edited markdown content
 */
async function shareEditedRecordingFile(token, fileId, timestamp, content) {
	await axios.post(
		generateOcsUrl('apps/spreed/api/v1/recording/{token}/file/{fileId}/share-edited', { token, fileId }),
		{
			timestamp,
			content,
		},
	)
}

export {
	canAccessProjectConversation,
	getRecordingFileContent,
	getWelcomeMessage,
	shareEditedRecordingFile,
	startCallRecording,
	stopCallRecording,
}
