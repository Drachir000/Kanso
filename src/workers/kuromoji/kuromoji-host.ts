import { TokenizerBuilder, type IpadicFeatures } from '@patdx/kuromoji';
import type {
  KuromojiCommand,
  KuromojiRequest,
  KuromojiResponse,
  KuromojiToken,
} from '@/workers/kuromoji-messages';
import { unpackDictionaryFile, type LoadDictionaryFile } from './dictionary-file';

type Tokenizer = Awaited<ReturnType<TokenizerBuilder['build']>>;

/** Everything that `kuromoji.worker.ts` does, apart from sending messages. */
export class KuromojiHost {
  private tokenizer: Promise<Tokenizer> | null = null;

  constructor(private readonly loadFile: LoadDictionaryFile) {}

  async answer(request: KuromojiRequest): Promise<KuromojiResponse> {
    const { id } = request;
    try {
      return { id, ok: true, value: await this.handle(request) };
    } catch (error) {
      return { id, ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  }

  private async handle(command: KuromojiCommand): Promise<KuromojiToken[] | null> {
    const tokenizer = await this.load();
    return command.type === 'tokenize' ? toTokens(tokenizer.tokenize(command.sentence)) : null;
  }

  /** Happens once, unless it fails. Then the next request tries again. */
  private load(): Promise<Tokenizer> {
    this.tokenizer ??= new TokenizerBuilder({
      loader: {
        loadArrayBuffer: async (name) => unpackDictionaryFile(await this.loadFile(name)),
      },
    })
      .build()
      .catch((error: unknown) => {
        this.tokenizer = null;
        throw error;
      });
    return this.tokenizer;
  }
}

const orNull = (value: string | undefined) =>
  value === undefined || value === '' || value === '*' ? null : value;

/**
 * Kuromoji counts positions from 1, and rare kanji as one character although they are two in a
 * string. Its tokens leave nothing out, so adding up their lengths gives the real positions.
 */
function toTokens(features: readonly IpadicFeatures[]): KuromojiToken[] {
  let wordPosition = 0;
  return features.map(({ surface_form: surface, reading, basic_form, pos, pos_detail_1 }) => {
    const token: KuromojiToken = {
      surface,
      reading: orNull(reading),
      basicForm: orNull(basic_form) ?? surface,
      pos,
      posDetail: pos_detail_1,
      wordPosition,
    };
    wordPosition += surface.length;
    return token;
  });
}
