<?php

declare(strict_types=1);
/**
 * SPDX-FileCopyrightText: 2026 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

namespace OCA\Talk\Tests\php\Service;

use OCA\Talk\Service\RecordingTranscriptFormatter;
use Test\TestCase;

class RecordingTranscriptFormatterTest extends TestCase {
	private RecordingTranscriptFormatter $formatter;

	public function setUp(): void {
		parent::setUp();

		$this->formatter = new RecordingTranscriptFormatter();
	}

	public function testKeepsRawTextOutput(): void {
		$this->assertSame(
			'raw transcript text',
			$this->formatter->format('raw transcript text', null),
		);
	}

	public function testFallsBackToPlainTextWhenTimelineIsMissing(): void {
		$output = json_encode([
			'text' => 'Hello there General Kenobi',
			'segments' => [
				['start' => 0.0, 'end' => 1.0, 'text' => 'Hello there'],
				['start' => 1.2, 'end' => 2.0, 'text' => 'General Kenobi'],
			],
		], JSON_THROW_ON_ERROR);

		$this->assertSame(
			'Hello there General Kenobi',
			$this->formatter->format($output, null),
		);
	}

	public function testFormatsSegmentsWithSpeakerNames(): void {
		$output = json_encode([
			'segments' => [
				['start' => 0.0, 'end' => 1.0, 'text' => 'Hello there'],
				['start' => 1.3, 'end' => 2.0, 'text' => 'how are you?'],
				['start' => 3.0, 'end' => 4.0, 'text' => 'I am fine'],
			],
		], JSON_THROW_ON_ERROR);

		$speakerTimeline = [
			'version' => 1,
			'segments' => [
				['start' => 0.0, 'end' => 2.1, 'displayName' => 'Alice'],
				['start' => 2.8, 'end' => 4.1, 'displayName' => 'Bob'],
			],
		];

		$this->assertSame(
			"Alice: Hello there how are you?\n\nBob: I am fine",
			$this->formatter->format($output, $speakerTimeline),
		);
	}

	public function testUsesUnknownSpeakerWhenNoTimelineSegmentOverlaps(): void {
		$output = json_encode([
			'segments' => [
				['start' => 10.0, 'end' => 11.0, 'text' => 'Nobody knows'],
			],
		], JSON_THROW_ON_ERROR);

		$speakerTimeline = [
			'segments' => [
				['start' => 0.0, 'end' => 1.0, 'displayName' => 'Alice'],
			],
		];

		$this->assertSame(
			'Unknown speaker: Nobody knows',
			$this->formatter->format($output, $speakerTimeline),
		);
	}

	public function testFallsBackToPlainTextWhenTimelineHasNoUsableSpeakerSegments(): void {
		$output = json_encode([
			'segments' => [
				['start' => 0.0, 'end' => 1.0, 'text' => 'Nobody knows'],
			],
		], JSON_THROW_ON_ERROR);

		$speakerTimeline = [
			'segments' => [],
		];

		$this->assertSame(
			'Nobody knows',
			$this->formatter->format($output, $speakerTimeline),
		);
	}

	public function testUsesNearestSpeakerWhenTimelineIsSlightlyShifted(): void {
		$output = json_encode([
			'segments' => [
				['start' => 0.0, 'end' => 1.0, 'text' => 'Hello there'],
			],
		], JSON_THROW_ON_ERROR);

		$speakerTimeline = [
			'segments' => [
				['start' => 3.0, 'end' => 5.0, 'displayName' => 'Alice'],
			],
		];

		$this->assertSame(
			'Alice: Hello there',
			$this->formatter->format($output, $speakerTimeline),
		);
	}

	public function testFormatsDiarizedSegmentsWithoutSpeakerTimelineAttribution(): void {
		$output = json_encode([
			'diarized' => true,
			'segments' => [
				['speaker' => 'A', 'start' => 0.0, 'end' => 1.0, 'text' => 'Hello there'],
				['speaker' => 'A', 'start' => 1.2, 'end' => 2.0, 'text' => 'how are you?'],
				['speaker' => 'B', 'start' => 3.0, 'end' => 4.0, 'text' => 'I am fine'],
			],
		], JSON_THROW_ON_ERROR);

		$speakerTimeline = [
			'segments' => [
				['start' => 0.0, 'end' => 4.0, 'displayName' => 'Alice'],
			],
		];

		$this->assertSame(
			"Speaker A: Hello there how are you?\n\nSpeaker B: I am fine",
			$this->formatter->format($output, $speakerTimeline),
		);
	}

	public function testMapsDiarizedSpeakersToNamesWithStrongTimelineOverlap(): void {
		$output = json_encode([
			'diarized' => true,
			'segments' => [
				['speaker' => 'A', 'start' => 0.0, 'end' => 7.0, 'text' => 'Hello there'],
				['speaker' => 'B', 'start' => 8.0, 'end' => 15.0, 'text' => 'General Kenobi'],
			],
		], JSON_THROW_ON_ERROR);

		$speakerTimeline = [
			'segments' => [
				['start' => 0.1, 'end' => 6.9, 'displayName' => 'Alice'],
				['start' => 8.1, 'end' => 14.9, 'displayName' => 'Bob'],
			],
		];

		$this->assertSame(
			"Alice: Hello there\n\nBob: General Kenobi",
			$this->formatter->format($output, $speakerTimeline),
		);
	}

	public function testFormatsDiarizedSegmentsChronologically(): void {
		$output = json_encode([
			'diarized' => true,
			'segments' => [
				['speaker' => 'B', 'start' => 3.0, 'end' => 4.0, 'text' => 'second'],
				['speaker' => 'A', 'start' => 0.0, 'end' => 1.0, 'text' => 'first'],
			],
		], JSON_THROW_ON_ERROR);

		$this->assertSame(
			"Speaker A: first\n\nSpeaker B: second",
			$this->formatter->format($output, null),
		);
	}

	public function testMapsDiarizedSpeakersUsingAudioActivitySegments(): void {
		$output = json_encode([
			'diarized' => true,
			'segments' => [
				['speaker' => 'A', 'start' => 0.0, 'end' => 1.4, 'text' => 'Short hello'],
				['speaker' => 'B', 'start' => 2.0, 'end' => 3.4, 'text' => 'Short reply'],
			],
		], JSON_THROW_ON_ERROR);

		$speakerTimeline = [
			'version' => 2,
			'segments' => [],
			'activitySegments' => [
				['start' => 0.1, 'end' => 1.3, 'displayName' => 'Alice', 'source' => 'audio-rms'],
				['start' => 2.1, 'end' => 3.3, 'displayName' => 'Bob', 'source' => 'audio-rms'],
			],
		];

		$this->assertSame(
			"Alice: Short hello\n\nBob: Short reply",
			$this->formatter->format($output, $speakerTimeline),
		);
	}

	public function testKeepsDiarizedSpeakerLabelWhenTimelineOverlapIsAmbiguous(): void {
		$output = json_encode([
			'diarized' => true,
			'segments' => [
				['speaker' => 'A', 'start' => 0.0, 'end' => 10.0, 'text' => 'Ambiguous speaker'],
			],
		], JSON_THROW_ON_ERROR);

		$speakerTimeline = [
			'segments' => [
				['start' => 0.0, 'end' => 6.0, 'displayName' => 'Alice'],
				['start' => 1.0, 'end' => 6.0, 'displayName' => 'Bob'],
			],
		];

		$this->assertSame(
			'Speaker A: Ambiguous speaker',
			$this->formatter->format($output, $speakerTimeline),
		);
	}

	public function testKeepsDiarizedSpeakerLabelWhenSpeakerLabelsMayResetAcrossChunks(): void {
		$output = json_encode([
			'diarized' => true,
			'speakerLabelsMayResetAcrossChunks' => true,
			'segments' => [
				['speaker' => 'A', 'start' => 0.0, 'end' => 7.0, 'text' => 'Do not map me'],
			],
		], JSON_THROW_ON_ERROR);

		$speakerTimeline = [
			'segments' => [
				['start' => 0.0, 'end' => 7.0, 'displayName' => 'Alice'],
			],
		];

		$this->assertSame(
			'Speaker A: Do not map me',
			$this->formatter->format($output, $speakerTimeline),
		);
	}
}
