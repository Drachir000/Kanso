First, please confirm you have full and detailed access to the “Ebook Reader App Vision” and “Kanso Project Foundation” Chats in this (“Kanso Phone Ebook Reader” as of right now) Gemini Notebook. In it, we discussed the overall vision and plan for this project, what to include, the technical stack, etc., and created the initial project setup. You should also be able to directly access some “.MD” files as other sources (like e.g. our \`SPEC.md\`). If you cannot access it, or feel that you lack context on it for some reason, please abort immediately and explain what you can and cannot see to me.

Now, in this chat, I want you to help me plan out and design some prompts. Later on we will create the prompts for Claude Code to start each slice, but for now we will focus on some general templates for you.

First, I want you to create the prompt I will then use in this chat later on (I will do so manually) to have you create the prompts for every slice of one phase. As an example, here is what I used in my last project (back then I created this by myself):

```
Please confirm you have full access to the "MuxForge Blueprint" and "MuxForge Plan/Slice Reviews" chats first. If you cannot access them to see the history, idea, vision, structure, and plan of this project, or otherwise feel you're lacking context, abort immediately and tell me so.

Please plan out Phase # in detail. Give me comprehensive and detailed Prompts for the slices, including their exact contents, warnings, etc. Please also tell me which model (currently available: "Opus 5.6", "Sonnet 5.6", "Fable 5.2" (only with AI credits), "Haiku 5.5", "opusplan") and effort ("low", "medium", "high", "xhigh", "max") to use in Claude Code each time.

Quick info for you:
- Right now, Claude seems to have more overall usage available (both in general and right now they have a bonus event with 2x usage).
- If at some point, either during this Phase or any other, it would be useful to have a sample file, a program running, etc., please tell me so and what, how, and where I can provide it.
```

As you can see, I already had a phrase to confirm its access to the project context in that prompt, and you will see something similar in the examples for the other prompts below. Please keep one such phrase at the start of every prompt. I did actually run into it once, because there was some weird issue. I eventually resolved it by removing and re-adding the chat in question to the Gemini Notebook, but if I hadn’t had such a phrase, you would have probably operated without or with far too little context and knowledge and invented/hallucinated the missing features along the way, or simply left out important parts. As I mentioned, the prompt and the phrase, both in this example and at the start of this prompt you’re currently working on, are designed completely on my own, and while I do have a vague feeling for what might and might not work well in prompts, I’m certainly no expert, so feel free to rework/reword it so it works best. Now, back to the actual prompt we’re currently working on. In my example prompt, you can already see clearly what it is I want the prompt to do, so please now create a professional, reliable, and overall better prompt template for that exact use case in this (Kanso) project. I will save all templates you create here, and then use them as we go. The priority of every prompt is to ensure the project is built according to the initial goal/vision, following its specifications, scope, etc. It should ensure no errors are made, no features are left out, and the quality is as high as possible. After this priority comes the requirement that the prompt templates should be as easy for me to use as possible. As you can see in that example, I only had to change one character and then had all prompts for an entire Phase as a result. The other prompt templates are similarly simple. Still, it’s only the second priority\!

Since I already explained what I want from the new prompt templates, I will simply paste the other ones I created below, so you can read them and, with them, my intentions, and then provide me with new ones, according to my priorities and instructions above.

The Prompt I used in the Verification Chat with you to verify the plan created by the coding agent. I would update the Phase \#, the Slice \#, and then paste the complete and exact plan into it:

```
Please confirm you have full access to the "MuxForge Blueprint" and "MuxForge Phase Planning" chats first. If you cannot access them, or otherwise feel like you have insufficient context and information, please immediately abort and tell me so.

I just let Claude Code create the Phase #, Slice # implementation plan, and here is what it came up with:

    ### PLAN ###

Now, please review the plan, make sure everything is correct, and fits the plan and scope as defined in "MuxForge Phase Planning" and the vision as defined in "MuxForge Blueprint".

Point out any errors, problems, etc., if they exist, and craft a response prompt. If everything is good enough to continue, create a go-ahead prompt (potentially containing reminders or very small adjustments). If there is absolutely nothing to correct/improve, tell me, so I can just accept the plan with one click.
```

The Prompt I used in the Verification Chat with you to verify the final result and success of a Slice created by the coding agent. I would update the Phase \#, the Slice \#, and then the final message the coding agent sent me, which usually gave a summary. With the new system, where it is supposed to create a summary/walkthrough file, perhaps that would be better, though?

```
Please confirm you have full access to the "MuxForge Blueprint" and "MuxForge Phase Planning" chats first. If you cannot access them, or otherwise feel like you have insufficient context and information, please immediately abort and tell me so.

I just let Claude Code implement the plan for Phase #, Slice #, and here is what it had to say after finishing:

    ### END OF SLICE MESSAGE ###

Now, please review the response, make sure everything is correct and fits the previously confirmed plan and scope and the vision as defined in "MuxForge Blueprint".

Point out any errors, problems, etc., if they exist, and craft a response prompt. Otherwise, just tell me if everything is fine.
If there are any manual checks or to-dos left for me, please point them out again now, too.
```

