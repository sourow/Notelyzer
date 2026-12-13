"""Train and merge the transcript term-extraction adapter on the pinned LiquidAI base."""

import argparse
from pathlib import Path

from corpus import load_split, messages, validate_splits

BASE = "LiquidAI/LFM2.5-1.2B-Instruct"
REVISION = "b9d816ab510f9a28dca37cb182e9da8b0226e13c"
MODULES = ["q_proj", "k_proj", "v_proj", "out_proj", "in_proj", "w1", "w2", "w3"]
MAX_LENGTH = 512


def encode_answer(row, tokenizer):
    prompt = messages(row)
    # One term per completion. Other reviewed terms are accepted during evaluation.
    target = row["terms"][0] if row["terms"] else ""
    answer = {"role": "assistant", "content": target}
    prefix = tokenizer.apply_chat_template(prompt, tokenize=True, add_generation_prompt=True)
    full = tokenizer.apply_chat_template(prompt + [answer], tokenize=True, add_generation_prompt=False)
    if not prefix or full[:len(prefix)] != prefix:
        raise ValueError(f"{row['id']}: training and generation prompts have different boundaries")
    suffix = full[len(prefix):]
    eos = tokenizer.eos_token_id
    if eos not in suffix:
        raise ValueError(f"{row['id']}: training template omitted the end-of-answer token")
    end = suffix.index(eos)
    answer_text = tokenizer.decode(suffix[:end], skip_special_tokens=False,
                                   clean_up_tokenization_spaces=False)
    if answer_text != target or (not target and end != 0):
        raise ValueError(f"{row['id']}: the supervised tokens do not reproduce the written answer")
    tokens = prefix + suffix[:end + 1]
    if len(tokens) > MAX_LENGTH:
        raise ValueError(f"{row['id']}: {len(tokens)} tokens exceed the {MAX_LENGTH}-token budget")
    return {"input_ids": tokens, "attention_mask": [1] * len(tokens),
            "labels": [-100] * len(prefix) + suffix[:end + 1]}


def fresh_directory(path):
    try:
        path.mkdir(parents=True)
    except FileExistsError as error:
        raise ValueError(f"choose a new output directory: {path}") from error


def train(args):
    import torch
    from peft import LoraConfig, get_peft_model
    from transformers import (AutoModelForCausalLM, AutoTokenizer, DataCollatorForSeq2Seq,
                              Trainer, TrainingArguments, set_seed)

    if not torch.cuda.is_available():
        raise ValueError("training needs a CUDA-enabled PyTorch installation on the rental host")
    if args.epochs < 1 or (args.max_steps != -1 and args.max_steps < 1):
        raise ValueError("use positive epochs and steps, or omit --max-steps")
    splits = {s: load_split(s) for s in ("train", "validation", "test")}
    validate_splits(splits)
    fresh_directory(args.output_dir)
    set_seed(42)
    tokenizer = AutoTokenizer.from_pretrained(BASE, revision=REVISION)
    tokenizer.padding_side = "right"
    if tokenizer.pad_token_id is None:
        tokenizer.pad_token = tokenizer.eos_token
    encoded = {s: [encode_answer(row, tokenizer) for row in splits[s]] for s in ("train", "validation")}
    bf16 = torch.cuda.is_bf16_supported()
    dtype = torch.bfloat16 if bf16 else torch.float16
    base = AutoModelForCausalLM.from_pretrained(BASE, revision=REVISION, dtype=dtype)
    base.config.use_cache = False
    adapter = LoraConfig(task_type="CAUSAL_LM", r=8, lora_alpha=16, lora_dropout=0.05,
                         bias="none", target_modules=MODULES, revision=REVISION)
    model = get_peft_model(base, adapter)
    model.print_trainable_parameters()
    settings = TrainingArguments(
        output_dir=str(args.output_dir / "checkpoints"),
        num_train_epochs=args.epochs, max_steps=args.max_steps,
        per_device_train_batch_size=1, per_device_eval_batch_size=1,
        gradient_accumulation_steps=4, learning_rate=1e-4,
        bf16=bf16, fp16=not bf16, seed=42, data_seed=42,
        eval_strategy="epoch", save_strategy="epoch", save_total_limit=2,
        load_best_model_at_end=True, metric_for_best_model="eval_loss", greater_is_better=False,
        logging_steps=1, report_to="none", label_names=["labels"], remove_unused_columns=False,
    )
    trainer = Trainer(model=model, args=settings,
                      train_dataset=encoded["train"], eval_dataset=encoded["validation"],
                      data_collator=DataCollatorForSeq2Seq(tokenizer, pad_to_multiple_of=8))
    trainer.train()
    destination = args.output_dir / "adapter"
    trainer.model.save_pretrained(destination)
    tokenizer.save_pretrained(destination)
    print(f"Adapter saved to {destination}")


def merge(args):
    import torch
    from peft import PeftConfig, PeftModel
    from transformers import AutoModelForCausalLM, AutoTokenizer

    if not (args.adapter / "adapter_config.json").is_file():
        raise ValueError(f"missing trained adapter configuration in {args.adapter}")
    config = PeftConfig.from_pretrained(str(args.adapter))
    if config.base_model_name_or_path != BASE or config.revision != REVISION:
        raise ValueError("adapter base or revision differs from this training recipe")
    fresh_directory(args.output_dir)
    base = AutoModelForCausalLM.from_pretrained(BASE, revision=REVISION, dtype=torch.float32)
    model = PeftModel.from_pretrained(base, str(args.adapter)).merge_and_unload(safe_merge=True)
    model.config.use_cache = True
    model.save_pretrained(args.output_dir, safe_serialization=True)
    AutoTokenizer.from_pretrained(str(args.adapter)).save_pretrained(args.output_dir)
    print(f"Merged Hugging Face model saved to {args.output_dir}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_subparsers(dest="mode", required=True)
    fit = modes.add_parser("train", help="fit a LoRA adapter using train and validation")
    fit.add_argument("--output-dir", type=Path, required=True)
    fit.add_argument("--epochs", type=int, default=2)
    fit.add_argument("--max-steps", type=int, default=-1, help="set to 1 for a GPU smoke run")
    export = modes.add_parser("merge", help="merge the selected adapter into its original base")
    export.add_argument("--adapter", type=Path, required=True)
    export.add_argument("--output-dir", type=Path, required=True)
    args = parser.parse_args()
    try:
        if args.mode == "train":
            train(args)
        else:
            merge(args)
    except (ImportError, OSError, ValueError) as exc:
        parser.exit(1, f"{exc}\n")


if __name__ == "__main__":
    main()
