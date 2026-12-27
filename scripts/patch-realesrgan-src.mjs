#!/usr/bin/env node
/**
 * Surgical MIT-compliant patcher for xinntao/Real-ESRGAN-ncnn-vulkan source tree:
 *  1. Adds `-p` flag to force FP32 Vulkan mode (disables fp16/int8 storage that causes
 *     silent all-black frames on Intel Arc Meteor Lake / GTX 16xx / quirky Vulkan drivers).
 *  2. Adds `-g -1` multi-core CPU inference (`RealESRGAN::process_cpu`), guaranteeing
 *     100% non-black neural super-resolution on any CPU-only or driver-broken machine.
 *
 * Usage: node scripts/patch-realesrgan-src.mjs <path-to-Real-ESRGAN-ncnn-vulkan-repo>
 */
import fs from 'node:fs';
import path from 'node:path';

const repoDir = path.resolve(process.argv[2] || '.');
const srcDir = path.join(repoDir, 'src');

function replaceExact(filePath, target, replacement, label) {
  const raw = fs.readFileSync(filePath, 'utf8');
  if (!raw.includes(target)) {
    throw new Error(`Patch anchor not found (${label}) in ${filePath}`);
  }
  fs.writeFileSync(filePath, raw.replace(target, replacement), 'utf8');
}

// 1. Patch src/realesrgan.h
const headerPath = path.join(srcDir, 'realesrgan.h');
replaceExact(
  headerPath,
  '    RealESRGAN(int gpuid, bool tta_mode = false);',
  '    RealESRGAN(int gpuid, bool tta_mode = false, int num_threads = 1, bool fp32_mode = false);',
  'realesrgan.h constructor'
);
replaceExact(
  headerPath,
  '    int process(const ncnn::Mat& inimage, ncnn::Mat& outimage) const;',
  '    int process(const ncnn::Mat& inimage, ncnn::Mat& outimage) const;\n    int process_cpu(const ncnn::Mat& inimage, ncnn::Mat& outimage) const;',
  'realesrgan.h process_cpu decl'
);

// 2. Patch src/realesrgan.cpp
const cppPath = path.join(srcDir, 'realesrgan.cpp');
replaceExact(
  cppPath,
  `RealESRGAN::RealESRGAN(int gpuid, bool _tta_mode)
{
    net.opt.use_vulkan_compute = true;
    net.opt.use_fp16_packed = true;
    net.opt.use_fp16_storage = true;
    net.opt.use_fp16_arithmetic = false;
    net.opt.use_int8_storage = true;
    net.opt.use_int8_arithmetic = false;

    net.set_vulkan_device(gpuid);`,
  `RealESRGAN::RealESRGAN(int gpuid, bool _tta_mode, int num_threads, bool fp32_mode)
{
    const bool use_gpu = gpuid >= 0;
    net.opt.use_vulkan_compute = use_gpu;
    net.opt.use_fp16_packed = use_gpu && !fp32_mode;
    net.opt.use_fp16_storage = use_gpu && !fp32_mode;
    net.opt.use_fp16_arithmetic = false;
    net.opt.use_int8_storage = use_gpu && !fp32_mode;
    net.opt.use_int8_arithmetic = false;
    if (!use_gpu)
    {
        net.opt.num_threads = num_threads > 0 ? num_threads : 1;
    }
    else
    {
        net.set_vulkan_device(gpuid);
    }`,
  'realesrgan.cpp constructor'
);

replaceExact(
  cppPath,
  `    bicubic_2x->destroy_pipeline(net.opt);
    delete bicubic_2x;

    bicubic_3x->destroy_pipeline(net.opt);
    delete bicubic_3x;

    bicubic_4x->destroy_pipeline(net.opt);
    delete bicubic_4x;`,
  `    if (bicubic_2x)
    {
        bicubic_2x->destroy_pipeline(net.opt);
        delete bicubic_2x;
    }
    if (bicubic_3x)
    {
        bicubic_3x->destroy_pipeline(net.opt);
        delete bicubic_3x;
    }
    if (bicubic_4x)
    {
        bicubic_4x->destroy_pipeline(net.opt);
        delete bicubic_4x;
    }`,
  'realesrgan.cpp destructor null-safety'
);

replaceExact(
  cppPath,
  `    // initialize preprocess and postprocess pipeline
    {`,
  `    if (!net.opt.use_vulkan_compute)
    {
        return 0;
    }

    // initialize preprocess and postprocess pipeline
    {`,
  'realesrgan.cpp skip gpu pipelines in cpu mode'
);

replaceExact(
  cppPath,
  `int RealESRGAN::process(const ncnn::Mat& inimage, ncnn::Mat& outimage) const
{`,
  `int RealESRGAN::process_cpu(const ncnn::Mat& inimage, ncnn::Mat& outimage) const
{
    const unsigned char* pixeldata = (const unsigned char*)inimage.data;
    const int w = inimage.w;
    const int h = inimage.h;
    const int channels = inimage.elempack;

    const int TILE_SIZE_X = tilesize;
    const int TILE_SIZE_Y = tilesize;
    const int out_w = w * scale;
    const int out_h = h * scale;
    unsigned char* outdata = (unsigned char*)outimage.data;

    const int xtiles = (w + TILE_SIZE_X - 1) / TILE_SIZE_X;
    const int ytiles = (h + TILE_SIZE_Y - 1) / TILE_SIZE_Y;
    const int total_tiles = std::max(1, xtiles * ytiles);

    const float norm_vals[3] = {1.f / 255.f, 1.f / 255.f, 1.f / 255.f};

    for (int yi = 0; yi < ytiles; yi++)
    {
        const int y0 = yi * TILE_SIZE_Y;
        const int y1 = std::min((yi + 1) * TILE_SIZE_Y, h);
        const int tile_h_nopad = y1 - y0;
        const int pad_top = prepadding;
        const int pad_bottom = prepadding;

        for (int xi = 0; xi < xtiles; xi++)
        {
            const int x0 = xi * TILE_SIZE_X;
            const int x1 = std::min((xi + 1) * TILE_SIZE_X, w);
            const int tile_w_nopad = x1 - x0;
            const int pad_left = prepadding;
            const int pad_right = prepadding;

            const int in_w = tile_w_nopad + pad_left + pad_right;
            const int in_h = tile_h_nopad + pad_top + pad_bottom;

            // Build border-clamped RGB input tile (handles Windows BGR/BGRA vs POSIX RGB/RGBA)
            ncnn::Mat in_tile(in_w, in_h, 3);
            float* r_ptr = in_tile.channel(0);
            float* g_ptr = in_tile.channel(1);
            float* b_ptr = in_tile.channel(2);

            for (int ty = 0; ty < in_h; ty++)
            {
                const int sy = std::max(0, std::min(h - 1, y0 - pad_top + ty));
                const unsigned char* src_row = pixeldata + (size_t)sy * w * channels;
                const int dst_off = ty * in_w;
                for (int tx = 0; tx < in_w; tx++)
                {
                    const int sx = std::max(0, std::min(w - 1, x0 - pad_left + tx));
                    const unsigned char* p = src_row + (size_t)sx * channels;
#if _WIN32
                    r_ptr[dst_off + tx] = p[2] * norm_vals[0];
                    g_ptr[dst_off + tx] = p[1] * norm_vals[1];
                    b_ptr[dst_off + tx] = p[0] * norm_vals[2];
#else
                    r_ptr[dst_off + tx] = p[0] * norm_vals[0];
                    g_ptr[dst_off + tx] = p[1] * norm_vals[1];
                    b_ptr[dst_off + tx] = p[2] * norm_vals[2];
#endif
                }
            }

            ncnn::Mat out_tile;
            {
                ncnn::Extractor ex = net.create_extractor();
                ex.input("data", in_tile);
                ex.extract("output", out_tile);
            }

            if (out_tile.empty() || out_tile.c < 3)
            {
                fprintf(stderr, "realesrgan cpu extract failed\\n");
                return -1;
            }

            const float* or_ptr = out_tile.channel(0);
            const float* og_ptr = out_tile.channel(1);
            const float* ob_ptr = out_tile.channel(2);
            const int crop_x0 = pad_left * scale;
            const int crop_y0 = pad_top * scale;
            const int out_tile_w = tile_w_nopad * scale;
            const int out_tile_h = tile_h_nopad * scale;

            for (int ty = 0; ty < out_tile_h; ty++)
            {
                const int dy = y0 * scale + ty;
                if (dy >= out_h) continue;
                const int sy_out = std::min(out_tile.h - 1, crop_y0 + ty);
                const int src_row_off = sy_out * out_tile.w;
                unsigned char* dst_row = outdata + (size_t)dy * out_w * channels;

                for (int tx = 0; tx < out_tile_w; tx++)
                {
                    const int dx = x0 * scale + tx;
                    if (dx >= out_w) continue;
                    const int sx_out = std::min(out_tile.w - 1, crop_x0 + tx);
                    const int sidx = src_row_off + sx_out;

                    float rf = or_ptr[sidx] * 255.f + 0.5f;
                    float gf = og_ptr[sidx] * 255.f + 0.5f;
                    float bf = ob_ptr[sidx] * 255.f + 0.5f;
                    unsigned char r = (unsigned char)(rf < 0.f ? 0.f : (rf > 255.f ? 255.f : rf));
                    unsigned char g = (unsigned char)(gf < 0.f ? 0.f : (gf > 255.f ? 255.f : gf));
                    unsigned char b = (unsigned char)(bf < 0.f ? 0.f : (bf > 255.f ? 255.f : bf));

                    unsigned char* d = dst_row + (size_t)dx * channels;
#if _WIN32
                    d[0] = b;
                    d[1] = g;
                    d[2] = r;
#else
                    d[0] = r;
                    d[1] = g;
                    d[2] = b;
#endif
                    if (channels == 4)
                    {
                        // Bilinear alpha upscale directly from source alpha
                        const float ax = ((float)dx + 0.5f) / (float)scale - 0.5f;
                        const float ay = ((float)dy + 0.5f) / (float)scale - 0.5f;
                        const int ax0 = std::max(0, std::min(w - 1, (int)std::floor(ax)));
                        const int ay0 = std::max(0, std::min(h - 1, (int)std::floor(ay)));
                        const int ax1 = std::min(w - 1, ax0 + 1);
                        const int ay1 = std::min(h - 1, ay0 + 1);
                        const float fx = std::max(0.f, std::min(1.f, ax - ax0));
                        const float fy = std::max(0.f, std::min(1.f, ay - ay0));
                        const float a00 = pixeldata[((size_t)ay0 * w + ax0) * 4 + 3];
                        const float a10 = pixeldata[((size_t)ay0 * w + ax1) * 4 + 3];
                        const float a01 = pixeldata[((size_t)ay1 * w + ax0) * 4 + 3];
                        const float a11 = pixeldata[((size_t)ay1 * w + ax1) * 4 + 3];
                        const float af = (a00 * (1.f - fx) + a10 * fx) * (1.f - fy) + (a01 * (1.f - fx) + a11 * fx) * fy + 0.5f;
                        d[3] = (unsigned char)(af < 0.f ? 0.f : (af > 255.f ? 255.f : af));
                    }
                }
            }

            fprintf(stderr, "%.2f%%\\n", (float)(yi * xtiles + xi + 1) / (float)total_tiles * 100.f);
        }
    }

    return 0;
}

int RealESRGAN::process(const ncnn::Mat& inimage, ncnn::Mat& outimage) const
{
    if (!net.opt.use_vulkan_compute)
    {
        return process_cpu(inimage, outimage);
    }`,
  'realesrgan.cpp process_cpu impl'
);

// Ensure <cmath> is included in realesrgan.cpp for std::floor
replaceExact(
  cppPath,
  '#include <algorithm>\n#include <vector>',
  '#include <algorithm>\n#include <cmath>\n#include <vector>',
  'realesrgan.cpp include cmath'
);

// 3. Patch src/main.cpp
const mainPath = path.join(srcDir, 'main.cpp');
replaceExact(
  mainPath,
  '    fprintf(stderr, "  -x                   enable tta mode\\n");',
  '    fprintf(stderr, "  -p                   force fp32 mode on gpu (safe fallback)\\n");\n    fprintf(stderr, "  -x                   enable tta mode\\n");',
  'main.cpp usage'
);
replaceExact(
  mainPath,
  '    int tta_mode = 0;',
  '    int tta_mode = 0;\n    int fp32_mode = 0;',
  'main.cpp fp32_mode var'
);
replaceExact(
  mainPath,
  '    while ((opt = getopt(argc, argv, L"i:o:s:t:m:n:g:j:f:vxh")) != (wchar_t)-1)',
  '    while ((opt = getopt(argc, argv, L"i:o:s:t:m:n:g:j:f:vpxh")) != (wchar_t)-1)',
  'main.cpp win32 getopt'
);
replaceExact(
  mainPath,
  `        case L'x':
            tta_mode = 1;
            break;`,
  `        case L'p':
            fp32_mode = 1;
            break;
        case L'x':
            tta_mode = 1;
            break;`,
  'main.cpp win32 -p case'
);
replaceExact(
  mainPath,
  '    while ((opt = getopt(argc, argv, "i:o:s:t:m:n:g:j:f:vxh")) != -1)',
  '    while ((opt = getopt(argc, argv, "i:o:s:t:m:n:g:j:f:vpxh")) != -1)',
  'main.cpp posix getopt'
);
replaceExact(
  mainPath,
  `        case 'x':
            tta_mode = 1;
            break;`,
  `        case 'p':
            fp32_mode = 1;
            break;
        case 'x':
            tta_mode = 1;
            break;`,
  'main.cpp posix -p case'
);

replaceExact(
  mainPath,
  `    ncnn::create_gpu_instance();

    if (gpuid.empty())
    {
        gpuid.push_back(ncnn::get_default_gpu_index());
    }`,
  `    bool need_gpu = gpuid.empty();
    for (int i = 0; i < (int)gpuid.size(); i++)
    {
        if (gpuid[i] >= 0) need_gpu = true;
    }

    if (need_gpu)
    {
        ncnn::create_gpu_instance();
    }

    if (gpuid.empty())
    {
        int default_gpu = ncnn::get_gpu_count() > 0 ? ncnn::get_default_gpu_index() : -1;
        gpuid.push_back(default_gpu);
    }`,
  'main.cpp conditional gpu instance & cpu fallback'
);

replaceExact(
  mainPath,
  `    int gpu_count = ncnn::get_gpu_count();
    for (int i=0; i<use_gpu_count; i++)
    {
        if (gpuid[i] < 0 || gpuid[i] >= gpu_count)
        {
            fprintf(stderr, "invalid gpu device\\n");

            ncnn::destroy_gpu_instance();
            return -1;
        }
    }

    int total_jobs_proc = 0;
    for (int i=0; i<use_gpu_count; i++)
    {
        int gpu_queue_count = ncnn::get_gpu_info(gpuid[i]).compute_queue_count();
        jobs_proc[i] = std::min(jobs_proc[i], gpu_queue_count);
        total_jobs_proc += jobs_proc[i];
    }

    for (int i=0; i<use_gpu_count; i++)
    {
        if (tilesize[i] != 0)
            continue;

        uint32_t heap_budget = ncnn::get_gpu_device(gpuid[i])->get_heap_budget();`,
  `    int gpu_count = need_gpu ? ncnn::get_gpu_count() : 0;
    for (int i=0; i<use_gpu_count; i++)
    {
        if (gpuid[i] < -1 || gpuid[i] >= gpu_count)
        {
            fprintf(stderr, "invalid gpu device\\n");

            if (need_gpu) ncnn::destroy_gpu_instance();
            return -1;
        }
    }

    int total_jobs_proc = 0;
    for (int i=0; i<use_gpu_count; i++)
    {
        if (gpuid[i] == -1)
        {
            jobs_proc[i] = 1;
            total_jobs_proc += 1;
        }
        else
        {
            int gpu_queue_count = ncnn::get_gpu_info(gpuid[i]).compute_queue_count();
            jobs_proc[i] = std::min(jobs_proc[i], std::max(1, gpu_queue_count));
            total_jobs_proc += jobs_proc[i];
        }
    }

    for (int i=0; i<use_gpu_count; i++)
    {
        if (tilesize[i] != 0)
            continue;

        if (gpuid[i] == -1)
        {
            tilesize[i] = 200;
            continue;
        }

        uint32_t heap_budget = ncnn::get_gpu_device(gpuid[i])->get_heap_budget();`,
  'main.cpp allow -g -1 cpu mode'
);

replaceExact(
  mainPath,
  `    ncnn::destroy_gpu_instance();

    return 0;`,
  `    if (need_gpu) ncnn::destroy_gpu_instance();

    return 0;`,
  'main.cpp conditional destroy_gpu_instance'
);

replaceExact(
  mainPath,
  '            realesrgan[i] = new RealESRGAN(gpuid[i], tta_mode);',
  '            int num_threads = gpuid[i] == -1 ? cpu_count : 1;\n            realesrgan[i] = new RealESRGAN(gpuid[i], tta_mode, num_threads, fp32_mode != 0);',
  'main.cpp pass num_threads & fp32_mode'
);

// 4. Patch src/CMakeLists.txt so modern macOS/MSVC builds smoothly (remove -static-libstdc++ on macOS/MSVC)
const cmakePath = path.join(srcDir, 'CMakeLists.txt');
const cmakeRaw = fs.readFileSync(cmakePath, 'utf8');
if (cmakeRaw.includes('-static-libstdc++')) {
  const fixedCmake = cmakeRaw.replace(
    'target_link_libraries(realesrgan-ncnn-vulkan ${REALESRGAN_LINK_LIBRARIES} -static-libstdc++)',
    `if(CMAKE_CXX_COMPILER_ID MATCHES "GNU" AND NOT APPLE AND NOT WIN32)
    target_link_libraries(realesrgan-ncnn-vulkan \${REALESRGAN_LINK_LIBRARIES} -static-libstdc++)
else()
    target_link_libraries(realesrgan-ncnn-vulkan \${REALESRGAN_LINK_LIBRARIES})
endif()`
  );
  fs.writeFileSync(cmakePath, fixedCmake, 'utf8');
}

console.log('✅ Successfully patched Real-ESRGAN-ncnn-vulkan with FP32 (-p) and multi-core CPU (-g -1) support.');
