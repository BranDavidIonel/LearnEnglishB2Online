<?php

namespace App\Http\Requests\Api;

/** Minutes of a video the learner says they watched: 1 to config('learning.xp.video_minutes_max'). */
class VideoRequest extends ApiRequest
{
    /** @return array<string, mixed> */
    public function rules(): array
    {
        return [
            'minutes' => ['required', 'integer', 'min:1', 'max:'.(int) config('learning.xp.video_minutes_max')],
        ];
    }
}
