<?php

declare(strict_types=1);
/**
 * SPDX-FileCopyrightText: 2026 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

namespace OCA\Talk\Service;

class RecordingTranscriptFormatter {
	private const MIN_OVERLAP_SECONDS = 0.2;
	private const MERGE_GAP_SECONDS = 2.0;
	private const MAX_NEAREST_GAP_SECONDS = 5.0;

	/**
	 * @param array<string, mixed>|null $speakerTimeline
	 */
	public function format(string $taskOutput, ?array $speakerTimeline): string {
		$transcription = json_decode($taskOutput, true);
		if (!is_array($transcription) || !isset($transcription['segments']) || !is_array($transcription['segments'])) {
			return $taskOutput;
		}

		if ($speakerTimeline === null || !isset($speakerTimeline['segments']) || !is_array($speakerTimeline['segments'])) {
			return $this->plainTextFromSegments($transcription['segments'], $taskOutput);
		}
		if (!$this->hasUsableSpeakerSegments($speakerTimeline['segments'])) {
			return $this->plainTextFromSegments($transcription['segments'], $taskOutput);
		}

		$blocks = [];
		foreach ($transcription['segments'] as $segment) {
			if (!is_array($segment) || !isset($segment['text'])) {
				continue;
			}

			$text = trim((string)$segment['text']);
			if ($text === '') {
				continue;
			}

			$start = $this->numberOrNull($segment['start'] ?? null);
			$end = $this->numberOrNull($segment['end'] ?? null);
			$speaker = $start !== null && $end !== null
				? $this->findSpeaker($speakerTimeline['segments'], $start, $end)
				: null;

			$speaker ??= 'Unknown speaker';

			$lastIndex = count($blocks) - 1;
			if ($lastIndex >= 0
				&& $blocks[$lastIndex]['speaker'] === $speaker
				&& $start !== null
				&& $blocks[$lastIndex]['end'] !== null
				&& $start - $blocks[$lastIndex]['end'] <= self::MERGE_GAP_SECONDS) {
				$blocks[$lastIndex]['text'] .= ' ' . $text;
				$blocks[$lastIndex]['end'] = $end;
				continue;
			}

			$blocks[] = [
				'speaker' => $speaker,
				'text' => $text,
				'end' => $end,
			];
		}

		if ($blocks === []) {
			return $this->plainTextFromSegments($transcription['segments'], $taskOutput);
		}

		return implode("\n\n", array_map(static function (array $block): string {
			return $block['speaker'] . ': ' . $block['text'];
		}, $blocks));
	}

	/**
	 * @param list<mixed> $segments
	 */
	private function plainTextFromSegments(array $segments, string $fallback): string {
		$text = [];
		foreach ($segments as $segment) {
			if (is_array($segment) && isset($segment['text'])) {
				$segmentText = trim((string)$segment['text']);
				if ($segmentText !== '') {
					$text[] = $segmentText;
				}
			}
		}

		return $text === [] ? $fallback : implode(' ', $text);
	}

	/**
	 * @param list<mixed> $speakerSegments
	 */
	private function findSpeaker(array $speakerSegments, float $start, float $end): ?string {
		$bestSpeaker = null;
		$bestOverlap = 0.0;
		$nearestSpeaker = null;
		$nearestGap = null;

		foreach ($speakerSegments as $speakerSegment) {
			if (!is_array($speakerSegment) || !isset($speakerSegment['displayName'])) {
				continue;
			}

			$speakerStart = $this->numberOrNull($speakerSegment['start'] ?? null);
			$speakerEnd = $this->numberOrNull($speakerSegment['end'] ?? null);
			if ($speakerStart === null || $speakerEnd === null) {
				continue;
			}

			$overlap = min($end, $speakerEnd) - max($start, $speakerStart);
			if ($overlap > $bestOverlap) {
				$bestOverlap = $overlap;
				$bestSpeaker = trim((string)$speakerSegment['displayName']);
			}

			$gap = 0.0;
			if ($end < $speakerStart) {
				$gap = $speakerStart - $end;
			} elseif ($start > $speakerEnd) {
				$gap = $start - $speakerEnd;
			}

			if ($nearestGap === null || $gap < $nearestGap) {
				$nearestGap = $gap;
				$nearestSpeaker = trim((string)$speakerSegment['displayName']);
			}
		}

		if ($bestOverlap >= self::MIN_OVERLAP_SECONDS && $bestSpeaker !== '') {
			return $bestSpeaker;
		}

		return $nearestGap !== null && $nearestGap <= self::MAX_NEAREST_GAP_SECONDS && $nearestSpeaker !== '' ? $nearestSpeaker : null;
	}

	/**
	 * @param list<mixed> $speakerSegments
	 */
	private function hasUsableSpeakerSegments(array $speakerSegments): bool {
		foreach ($speakerSegments as $speakerSegment) {
			if (!is_array($speakerSegment) || trim((string)($speakerSegment['displayName'] ?? '')) === '') {
				continue;
			}

			if ($this->numberOrNull($speakerSegment['start'] ?? null) !== null
				&& $this->numberOrNull($speakerSegment['end'] ?? null) !== null) {
				return true;
			}
		}

		return false;
	}

	private function numberOrNull(mixed $value): ?float {
		if (!is_int($value) && !is_float($value)) {
			return null;
		}

		return (float)$value;
	}
}
